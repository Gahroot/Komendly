import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Api } from "../src/client.js";
import { downloadTo, filenameFromDisposition, uploadFile } from "../src/files.js";
import { readSse } from "../src/mcp.js";

describe("PR5 CLI resilience & resource cleanup", () => {
  it("filenameFromDisposition handles malformed percent-encoding without throwing", () => {
    expect(filenameFromDisposition("attachment; filename*=UTF-8''bad%ZZname.mp4")).toBe("bad%ZZname.mp4");
    expect(filenameFromDisposition("attachment; filename*=UTF-8''hello%20world.mp4")).toBe("hello world.mp4");
  });

  it("Api.raw attaches a default AbortSignal timeout when omitted", async () => {
    let sawSignal = false;
    const api = new Api({
      baseUrl: "https://example.test",
      apiKey: "k",
      fetch: async (_url, init) => {
        sawSignal = Boolean(init?.signal);
        return new Response("{}", { status: 200 });
      },
    });
    await api.raw("/api/test");
    expect(sawSignal).toBe(true);
  });

  it("uploadFile streams via Blob and cancels put response bodies on success and failure", async () => {
    const dir = await mkdtemp(join(tmpdir(), "komendly-cli-pr5-"));
    try {
      const file = join(dir, "sample.mp4");
      await writeFile(file, "hello video");
      let cancelled = 0;
      let sawBlob = false;
      const api = new Api({
        baseUrl: "https://example.test",
        apiKey: "k",
        fetch: async (url, init) => {
          const u = String(url);
          if (u.endsWith("/api/studio/uploads")) {
            return new Response(JSON.stringify({ upload: { id: "u1", filename: "sample.mp4", mime: "video/mp4", bytes: 11, status: "pending" }, putUrl: "https://storage.test/put" }), { status: 200 });
          }
          if (u === "https://storage.test/put") {
            sawBlob = init?.body instanceof Blob;
            return {
              ok: true,
              status: 200,
              body: { cancel: async () => { cancelled++; } },
            } as unknown as Response;
          }
          return new Response(JSON.stringify({ upload: { id: "u1", filename: "sample.mp4", mime: "video/mp4", bytes: 11, status: "uploaded" } }), { status: 200 });
        },
      });
      const res = await uploadFile(api, file, { log: () => undefined });
      expect(res.upload_id).toBe("u1");
      expect(sawBlob).toBe(true);
      expect(cancelled).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("downloadTo cancels redirect and error response bodies", async () => {
    const dir = await mkdtemp(join(tmpdir(), "komendly-cli-dl-"));
    try {
      let redirectCancelled = 0;
      let errCancelled = 0;
      const api = new Api({
        baseUrl: "https://example.test",
        apiKey: "k",
        fetch: async (url) => {
          if (String(url).startsWith("https://example.test/")) {
            return {
              status: 302,
              ok: false,
              headers: new Headers({ location: "https://storage.test/file.mp4" }),
              body: { cancel: async () => { redirectCancelled++; } },
            } as unknown as Response;
          }
          return {
            status: 403,
            ok: false,
            headers: new Headers(),
            body: { cancel: async () => { errCancelled++; } },
          } as unknown as Response;
        },
      });
      await expect(downloadTo(api, "/api/file", dir, "fallback.mp4")).rejects.toThrow(/HTTP 403/);
      expect(redirectCancelled).toBe(1);
      expect(errCancelled).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("readSse cancels unfinished stream and releases lock when callback throws", async () => {
    const cancelSpy = vi.fn(async () => undefined);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("data: {\"ok\":true}\n\n"));
      },
      cancel: cancelSpy,
    });
    await expect(readSse(stream, () => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(stream.locked).toBe(false);
  });
});
