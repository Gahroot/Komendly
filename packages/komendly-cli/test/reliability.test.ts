import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Api } from "../src/client.js";
import { downloadTo } from "../src/files.js";
import { isLocalUrl } from "../src/launch.js";

describe("CLI reliability fixes", () => {
  it("recognizes IPv4-mapped IPv6 and trailing-dot localhost in isLocalUrl", () => {
    expect(isLocalUrl("http://[::ffff:7f00:1]:3000")).toBe(true);
    expect(isLocalUrl("http://[::ffff:127.0.0.1]/")).toBe(true);
    expect(isLocalUrl("http://[::ffff:10.0.0.5]/")).toBe(true);
    expect(isLocalUrl("http://localhost.:3000")).toBe(true);
    expect(isLocalUrl("https://app.example.com")).toBe(false);
    expect(isLocalUrl("http://[::ffff:8.8.8.8]/")).toBe(false);
  });

  it("follows multi-hop redirects without leaking bearer token cross-origin and renames from .part", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kmd-dl-"));
    try {
      const seen: Array<{ url: string; auth: string | null }> = [];
      const fetchFn: typeof fetch = async (input, init) => {
        const u = String(input);
        const h = new Headers(init?.headers);
        seen.push({ url: u, auth: h.get("authorization") });
        if (u === "https://api.komendly.test/api/ads/runs/r1/download") {
          return new Response(null, { status: 302, headers: { location: "/api/ads/runs/r1/signed" } });
        }
        if (u === "https://api.komendly.test/api/ads/runs/r1/signed") {
          return new Response(null, { status: 302, headers: { location: "https://cdn.storage.test/blob.zip" } });
        }
        if (u === "https://cdn.storage.test/blob.zip") {
          return new Response(null, { status: 302, headers: { location: "https://api.komendly.test/back-to-origin" } });
        }
        return new Response("hello zip", { status: 200, headers: { "content-type": "application/zip" } });
      };
      const api = new Api({ baseUrl: "https://api.komendly.test", apiKey: "kmd_secret", fetch: fetchFn });
      const saved = await downloadTo(api, "/api/ads/runs/r1/download", dir, "r1-ads.zip");
      expect(saved.bytes).toBe(9);
      expect(await readFile(saved.path, "utf8")).toBe("hello zip");
      expect(await readdir(dir)).toEqual(["r1-ads.zip"]);
      expect(seen).toEqual([
        { url: "https://api.komendly.test/api/ads/runs/r1/download", auth: "Bearer kmd_secret" },
        { url: "https://api.komendly.test/api/ads/runs/r1/signed", auth: "Bearer kmd_secret" },
        { url: "https://cdn.storage.test/blob.zip", auth: null },
        { url: "https://api.komendly.test/back-to-origin", auth: null },
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("removes .part file when download stream fails", async () => {
    const dir = await mkdtemp(join(tmpdir(), "kmd-dl-fail-"));
    try {
      const fetchFn: typeof fetch = async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("partial"));
              controller.error(new Error("boom"));
            },
          }),
          { status: 200 },
        );
      const api = new Api({ baseUrl: "https://api.komendly.test", apiKey: "kmd_secret", fetch: fetchFn });
      await expect(downloadTo(api, "/file", dir, "out.bin")).rejects.toThrow("boom");
      expect(await readdir(dir)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
