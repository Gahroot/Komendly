import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { customerMemoryTick } from "../src/customerintel/tick";
import { __configureCrawlBrowserForTest, closeCrawlBrowser, withCrawlContext } from "../src/jobs/extract/crawl";
import { extractComposedHashes, runBriefUsage, runComposedHashes, summarizeRunBriefs } from "../src/jobs/render";
import { loadImageMeta } from "../src/render/static/imagery";
import { Runner } from "../src/runner";

describe("engine memory & query efficiency", () => {
  it("Runner closes idle render browser when inactive, respects open contexts, and relaunches seamlessly on next render", async () => {
    let launches = 0;
    let closes = 0;
    let openContexts: unknown[] = [];
    const handlers = new Map<string, () => void>();
    const launchBrowser = async () => {
      launches++;
      return {
        on: (ev: string, fn: () => void) => handlers.set(ev, fn),
        contexts: () => openContexts,
        close: async () => {
          closes++;
          handlers.get("disconnected")?.();
        },
      } as never;
    };

    const runner = new Runner({
      db: { engineHeartbeat: { upsert: async () => ({}) } } as never,
      storage: {} as never,
      provider: { name: "codex", text: async () => ({ text: "", json: null, usage: { costMicros: 0, latencyMs: 0 } }), image: async () => { throw new Error("unused"); }, health: async () => ({ ok: true }) },
      config: { workerId: "w", scratchDir: tmpdir(), assetTtlDays: 30, pollMs: 1000, heartbeatMs: 1000 } as never,
      launchBrowser,
      idleBrowserMs: 40,
    });

    const ctxRunner = runner as unknown as { shared: { renderBrowser: () => Promise<unknown>; withRenderBrowser: <T>(fn: (b: unknown) => Promise<T>) => Promise<T> } };
    // Hold an open context (like studioCaptureJob / bonus check): must NOT close while open
    openContexts = [{}];
    await ctxRunner.shared.renderBrowser();
    await new Promise((r) => setTimeout(r, 90));
    expect(launches).toBe(1);
    expect(closes).toBe(0);

    // Release contexts: idle reaper closes browser promptly
    openContexts = [];
    await new Promise((r) => setTimeout(r, 120));
    expect(closes).toBe(1);

    // Next render launches a fresh browser transparently
    await ctxRunner.shared.withRenderBrowser(async () => "ok");
    expect(launches).toBe(2);
    await runner.stop(100);
    expect(closes).toBe(2);
  });

  it("customerMemoryTick deduplicates runs by workspaceId and batches adsEvent freshness check", async () => {
    const now = new Date("2026-12-16T12:00:00Z");
    let findFirstCalls = 0;
    let findManyCalls = 0;
    const logs: string[] = [];
    const origWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: string | Uint8Array, ...rest: unknown[]) => {
      const s = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      if (s.includes("customer memory dry run")) {
        logs.push(s);
        return true;
      }
      return (origWrite as (...args: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof process.stdout.write;
    try {
      const db = {
        adsFeatureFlag: { findUnique: async () => ({ enabled: true }) },
        adRun: {
          findMany: async () => [
            { workspaceId: "ws1", brandProfileId: "bp1" },
            { workspaceId: "ws1", brandProfileId: "bp2" },
            { workspaceId: "ws2", brandProfileId: null },
          ],
        },
        adsEvent: {
          findFirst: async () => { findFirstCalls++; return null; },
          findMany: async () => { findManyCalls++; return [{ workspaceId: "ws2", createdAt: new Date(now.getTime() - 1000) }]; },
        },
        engineHeartbeat: { findUnique: async () => null, upsert: async () => ({}) },
      };
      const r = await customerMemoryTick(db as never, now, { CM_DRY_RUN: "1" });
      expect(findFirstCalls).toBe(0);
      expect(findManyCalls).toBe(1);
      expect(r).toEqual({ enabled: true, candidates: 1, refreshed: 0 });
      expect(logs).toHaveLength(1);
      expect(logs[0]).toContain("ws1");
    } finally {
      process.stdout.write = origWrite;
    }
  });

  it("summarizeRunBriefs / runBriefUsage consolidates sibling template, field, and asset usage into one query", async () => {
    let queries = 0;
    const rows = [
      { visualBrief: { assetKeys: ["a"], render: { template: "photo_split", field: "dark", assetKeys: ["b"] } } },
      { visualBrief: { assetKeys: ["c"], render: { template: "hero", field: "accent" } } },
    ];
    const db = { ad: { findMany: async () => { queries++; return rows; } } };
    const usage = await runBriefUsage(db as never, "r1", "ad0");
    expect(queries).toBe(1);
    expect(usage).toEqual({ templates: ["hero", "photo_split"], fields: ["accent", "dark"], assets: ["b", "c"] });
    expect(summarizeRunBriefs(rows)).toEqual(usage);
  });

  it("loadImageMeta handles upright <=2400px assets and >2400px oversized assets accurately", async () => {
    const dir = await mkdtemp(join(tmpdir(), "img-meta-"));
    try {
      const small = join(dir, "small.jpg");
      const big = join(dir, "big.jpg");
      const png = join(dir, "cutout.png");
      await Promise.all([
        sharp({ create: { width: 1200, height: 900, channels: 3, background: { r: 80, g: 120, b: 160 } } }).jpeg().toFile(small),
        sharp({ create: { width: 3000, height: 2000, channels: 3, background: { r: 200, g: 100, b: 50 } } }).jpeg().toFile(big),
        sharp({ create: { width: 800, height: 800, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toFile(png),
      ]);
      const [mSmall, mBig, mPng] = await Promise.all([
        loadImageMeta({ key: "small", kind: "photo", width: 1200, height: 900, hasFace: false, path: small, sourceUrl: "https://ex.com/s.jpg" }),
        loadImageMeta({ key: "big", kind: "photo", width: 3000, height: 2000, hasFace: false, path: big, sourceUrl: "https://ex.com/b.jpg" }),
        loadImageMeta({ key: "png", kind: "product", width: 800, height: 800, hasFace: false, path: png, sourceUrl: "https://ex.com/p.png" }),
      ]);
      expect(mSmall).toMatchObject({ width: 1200, height: 900, alpha: false });
      expect(mSmall?.uri.startsWith("data:image/jpeg;base64,")).toBe(true);
      expect(mBig).toMatchObject({ width: 3000, height: 2000, alpha: false });
      expect(mPng).toMatchObject({ width: 800, height: 800, alpha: true });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("extractComposedHashes extracts and sorts composed render hashes consistently with runComposedHashes", async () => {
    let queries = 0;
    const rows = [
      { visualBrief: { render: { hash: "z-hash", template: "hero" } } },
      { visualBrief: { render: { hash: "a-hash", template: "quote" } } },
      { visualBrief: { render: { template: "no_hash" } } },
    ];
    const db = { ad: { findMany: async () => { queries++; return rows; } } };
    expect(extractComposedHashes(rows)).toEqual(["a-hash", "z-hash"]);
    expect(await runComposedHashes(db as never, "r1", "ad0")).toEqual(["a-hash", "z-hash"]);
    expect(queries).toBe(1);
  });

  it("crawl browser pool shares one browser across crawls, isolates context aborts, recovers from disconnects, and reaps when idle", async () => {
    let launches = 0;
    let browserCloses = 0;
    let contextCloses = 0;
    let openCtxs: Array<{ closed: boolean }> = [];
    let connected = true;
    const listeners = new Map<string, () => void>();
    await __configureCrawlBrowserForTest({
      idleMs: 50,
      launch: async () => {
        launches++;
        connected = true;
        return {
          on: (ev: string, fn: () => void) => listeners.set(ev, fn),
          isConnected: () => connected,
          contexts: () => openCtxs.filter((c) => !c.closed),
          newContext: async () => {
            if (!connected) throw new Error("Browser has been closed");
            const state = { closed: false };
            openCtxs.push(state);
            return {
              close: async () => {
                if (!state.closed) {
                  state.closed = true;
                  contextCloses++;
                }
              },
              state,
            };
          },
          close: async () => {
            if (connected) {
              connected = false;
              browserCloses++;
              listeners.get("disconnected")?.();
            }
          },
        } as never;
      },
    });

    try {
      // Two concurrent crawls share 1 browser launch; aborting #1 closes only #1's context.
      const ac1 = new AbortController();
      const first = withCrawlContext({}, 5_000, ac1.signal, async (ctx) => {
        const s = (ctx as unknown as { state: { closed: boolean } }).state;
        ac1.abort(new Error("cancel crawl 1"));
        await new Promise((r) => setTimeout(r, 10));
        expect(s.closed).toBe(true);
        return "one";
      });
      const second = withCrawlContext({}, 5_000, undefined, async (ctx) => {
        const s = (ctx as unknown as { state: { closed: boolean } }).state;
        await new Promise((r) => setTimeout(r, 25));
        expect(s.closed).toBe(false);
        return "two";
      });
      expect(await Promise.all([first, second])).toEqual(["one", "two"]);
      expect(launches).toBe(1);
      expect(browserCloses).toBe(0);
      expect(contextCloses).toBe(2);

      // Idle reaper closes browser once no crawl contexts remain active.
      await new Promise((r) => setTimeout(r, 120));
      expect(browserCloses).toBe(1);

      // Next crawl launches cleanly and recovers automatically if browser crashes right before newContext.
      await withCrawlContext({}, 5_000, undefined, async () => "three");
      expect(launches).toBe(2);
      connected = false;
      await withCrawlContext({}, 5_000, undefined, async () => "four");
      expect(launches).toBe(3);

      await closeCrawlBrowser();
      expect(browserCloses).toBeGreaterThanOrEqual(2);
    } finally {
      await __configureCrawlBrowserForTest();
    }
  });
});
