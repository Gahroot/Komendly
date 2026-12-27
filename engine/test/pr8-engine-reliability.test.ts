import { describe, expect, it, vi } from "vitest";
import { retryDelayMs, codexImage } from "../src/providers/codex-images";
import { cleanupJob } from "../src/jobs/cleanup";
import { renderComposedAd } from "../src/render/composed/index";
import type { AIProvider } from "../src/providers/types";
import type { AdSpec } from "../../src/lib/ads/contracts";
import type { BrandKit } from "../src/render/static/types";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

describe("PR C engine reliability, timeouts, usage metering, and cleanup", () => {
  it("retryDelayMs caps numeric and HTTP-date Retry-After headers at 60s", () => {
    expect(retryDelayMs(1, "3600")).toBe(60_000);
    const future = new Date(Date.now() + 600_000).toUTCString();
    expect(retryDelayMs(1, future)).toBe(60_000);
    expect(retryDelayMs(1, "5")).toBe(5_000);
  });

  it("codexImage passes an abortable timeout signal even without caller signal", async () => {
    let seenSignal: AbortSignal | undefined;
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      seenSignal = init?.signal ?? undefined;
      return new Response(JSON.stringify({ data: [{ b64_json: Buffer.from("ok").toString("base64") }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const buf = await codexImage({
      prompt: "test",
      size: "1024x1024",
      quality: "low",
      background: "opaque",
      token: "tok",
      accountId: "acc",
      fetchImpl,
    });
    expect(buf.toString()).toBe("ok");
    expect(seenSignal).toBeDefined();
    expect(seenSignal?.aborted).toBe(false);
  });

  it("cleanupJob preserves AdAsset rows whose S3 deletion returned failedKeys", async () => {
    const deleteMany = vi.fn(async () => ({ count: 1 }));
    const updateMany = vi.fn(async () => ({ count: 0 }));
    const db = {
      creditLedger: { findMany: vi.fn(async () => []) },
      adsWorkspace: { findMany: vi.fn(async () => []) },
      adAsset: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([
            { id: "a1", storageKey: "runs/r1/ok.png" },
            { id: "a2", storageKey: "runs/r1/fail.png" },
          ])
          .mockResolvedValueOnce([]),
        deleteMany,
        updateMany,
      },
      adJob: { findMany: vi.fn(async () => []), updateMany: vi.fn(async () => ({ count: 0 })) },
      adRun: { findMany: vi.fn(async () => []) },
      metaLead: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    };
    const storage = {
      put: vi.fn(),
      get: vi.fn(),
      presignGet: vi.fn(),
      deleteRunObjects: vi.fn(async () => 1),
      deleteRunObjectsDetailed: vi.fn(async () => ({ deleted: 1, failedKeys: ["runs/r1/fail.png"] })),
      ping: vi.fn(),
    };
    const res = (await cleanupJob({
      db: db as never,
      storage: storage as never,
      now: () => new Date("2026-12-26T00:00:00Z"),
    } as never)) as { deleted: number };
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["a1"] } } });
    expect(res.deleted).toBe(1);
  });

  it("renderComposedAd attaches accumulated usage on transport error after earlier calls", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "pr8-comp-"));
    try {
      const provider = {
        image: vi
          .fn()
          .mockResolvedValueOnce({ png: Buffer.alloc(0), usage: { costMicros: 500, latencyMs: 10 } })
          .mockRejectedValueOnce(new Error("fetch failed")),
        text: vi.fn(async () => ({ text: "{}", usage: { costMicros: 100, latencyMs: 5 } })),
      } as unknown as AIProvider;
      const spec = {
        index: 0,
        headline: "Hi",
        cta: "Try",
        body: "",
        visual: { concept: "c", assetKeys: [] },
      } as unknown as AdSpec;
      const brand = {
        brandName: "Acme",
        assets: [],
        colors: [],
        fonts: [],
        logoPath: null,
      } as unknown as BrandKit;
      let caught: unknown;
      try {
        await renderComposedAd({ spec, brand, ratios: ["4:5", "1:1"], workDir: dir, provider });
      } catch (e) {
        caught = e;
      }
      expect(caught).toBeDefined();
      expect((caught as { usage?: Array<{ costMicros: number }> }).usage?.[0]?.costMicros).toBe(500);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
