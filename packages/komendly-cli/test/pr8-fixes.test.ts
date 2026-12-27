import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Api } from "../src/client.js";
import { downloadTo } from "../src/files.js";
import { readSse } from "../src/mcp.js";

describe("PR E komendly-cli fixes", () => {
  it("downloadTo honors explicit targetName instead of content-disposition header", async () => {
    const dir = await mkdtemp(join(tmpdir(), "komendly-cli-pr8-"));
    try {
      const api = new Api({
        baseUrl: "https://example.test",
        apiKey: "k",
        fetch: async () => new Response("video-bytes", {
          status: 200,
          headers: { "content-disposition": 'attachment; filename="server-default.mp4"' },
        }),
      });
      const res = await downloadTo(api, "/api/studio/media?render=r1", dir, "fallback.mp4", "custom.mp4");
      expect(res.path).toBe(join(dir, "custom.mp4"));
      expect(await readFile(res.path, "utf8")).toBe("video-bytes");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("readSse buffers CRLF split across chunk boundaries without emitting a premature event", async () => {
    const enc = new TextEncoder();
    const chunks = [
      enc.encode('data: {"a":1}\r'),
      enc.encode('\ndata: {"b":2}\r'),
      enc.encode('\n\r\n'),
    ];
    let i = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(ctrl) {
        if (i < chunks.length) ctrl.enqueue(chunks[i++]!);
        else ctrl.close();
      },
    });
    const events: string[] = [];
    await readSse(stream, (d) => events.push(d));
    expect(events).toEqual(['{"a":1}\n{"b":2}']);
  });
});
