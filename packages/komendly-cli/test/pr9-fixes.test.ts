import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { runMcpBridge } from "../src/mcp.js";

describe("PR E komendly-cli MCP stream handling", () => {
  it("cancels unread 202 response body and emits JSON-RPC error on mid-stream SSE failure", async () => {
    let cancelled202 = false;
    const written: string[] = [];
    const logs: string[] = [];
    let call = 0;

    const fetchImpl = async () => {
      call++;
      if (call === 1) {
        return new Response(new ReadableStream({
          cancel() { cancelled202 = true; },
        }), { status: 202 });
      }
      const broken = new ReadableStream<Uint8Array>({
        start(ctrl) {
          ctrl.error(new Error("socket closed"));
        },
      });
      return new Response(broken, { status: 200, headers: { "content-type": "text/event-stream" } });
    };

    const input = Readable.from([
      `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
      `${JSON.stringify({ jsonrpc: "2.0", id: 42, method: "tools/list" })}\n`,
    ]);

    await runMcpBridge({
      baseUrl: "https://example.test",
      apiKey: "k",
      fetch: fetchImpl as unknown as typeof fetch,
      input,
      write: (line) => written.push(line),
      log: (line) => logs.push(line),
    });

    expect(cancelled202).toBe(true);
    expect(written).toHaveLength(1);
    const parsed = JSON.parse(written[0]!);
    expect(parsed.id).toBe(42);
    expect(parsed.error.code).toBe(-32000);
    expect(parsed.error.message).toMatch(/socket closed/i);
  });
});
