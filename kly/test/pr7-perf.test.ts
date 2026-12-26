import { describe, expect, it } from "vitest";
import { igReelInsights, fbReelInsights } from "../../src/lib/kly/social-core";
import { firstCertAt } from "../src/new-business";
import { createSourceRuntime } from "../src/sources";
import { listMaildosoAccounts, listPrewarmedDomains } from "../src/maildoso";
import { reelsState, reelInsightsTick } from "../src/reels";
import { fakeDb } from "./fakes";
import { randomBytes } from "node:crypto";
import { sealSecret } from "../src/mailboxes";
import { spamCheckDomainTick } from "../src/warmup";

describe("PR7 kly reliability and performance guards", () => {
  it("firstCertAt parses timezone offsets without appending Z", () => {
    const d = firstCertAt([
      { not_before: "2026-12-20T12:00:00+00:00" },
      { not_before: "2026-12-19T12:00:00-05:00" },
    ]);
    expect(d?.toISOString()).toBe("2026-12-19T17:00:00.000Z");
  });

  it("createSourceRuntime().sleep removes abort listener after timer fires", async () => {
    const ac = new AbortController();
    let adds = 0;
    let removes = 0;
    const origAdd = ac.signal.addEventListener.bind(ac.signal);
    const origRemove = ac.signal.removeEventListener.bind(ac.signal);
    ac.signal.addEventListener = (...args: Parameters<typeof origAdd>) => {
      adds++;
      return origAdd(...args);
    };
    ac.signal.removeEventListener = (...args: Parameters<typeof origRemove>) => {
      removes++;
      return origRemove(...args);
    };
    const rt = createSourceRuntime();
    await rt.sleep(1, ac.signal);
    expect(adds).toBe(1);
    expect(removes).toBe(1);
  });

  it("Maildoso fetch calls always attach a default timeout AbortSignal", async () => {
    const signals: Array<AbortSignal | undefined> = [];
    const f = async (_url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => {
      signals.push(init.signal);
      return { ok: true, status: 200, json: async () => ({ items: [], meta: { total: 0 } }) };
    };
    await listMaildosoAccounts("tok", f);
    const f2 = async (_url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => {
      signals.push(init.signal);
      return { ok: true, status: 200, json: async () => [] };
    };
    await listPrewarmedDomains("tok", f2);
    expect(signals).toHaveLength(2);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
    expect(signals[1]).toBeInstanceOf(AbortSignal);
  });

  it("reelsState filters klySocialPost by readyIds instead of unbounded take:1000", async () => {
    const f = fakeDb({
      adsFeatureFlag: { findUnique: () => ({ key: "sys_reels", enabled: true }) },
      klySocialPost: { findMany: () => [] },
      adsEvent: { findMany: (a) => ((a as { where?: { name?: string } }).where?.name === "reel_ready" ? [{ props: { reelId: "r-1" } }, { props: { reelId: "r-2" } }] : []) },
    });
    const out = await reelsState(f.db, new Date("2026-12-25T15:00:00Z"));
    expect(out.ready).toBe(true);
    const usedQuery = f.of("klySocialPost", "findMany").find((q) => (q as { where?: { sourceKind?: string } }).where?.sourceKind === "reel") as { where?: { sourceRef?: { in: string[] } } };
    expect(usedQuery.where?.sourceRef).toEqual({ in: ["r-1", "r-2"] });
  });

  it("igReelInsights and fbReelInsights fetch metrics concurrently", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const f = async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      inFlight--;
      return { ok: true, status: 200, json: async () => ({ data: [{ values: [{ value: 10 }] }] }) };
    };
    const ig = await igReelInsights(f as never, "v25.0", "m1", "tok");
    expect(maxInFlight).toBeGreaterThanOrEqual(7);
    expect(ig.metrics.views).toBe(10);

    inFlight = 0;
    maxInFlight = 0;
    const fb = await fbReelInsights(f as never, "v25.0", "v1", "tok");
    expect(maxInFlight).toBeGreaterThanOrEqual(4);
    expect(fb.metrics.blue_reels_play_count).toBe(10);
  });

  it("reelInsightsTick batches insight rows with createMany", async () => {
    const key = randomBytes(32).toString("base64");
    const f = fakeDb({
      adsFeatureFlag: { findUnique: () => ({ key: "sys_reels", enabled: true }) },
      adsEvent: { findFirst: () => null, findMany: () => [], createMany: () => ({ count: 2 }), create: () => ({}) },
      klySocialConnection: { findUnique: () => ({ id: "komendly", pageId: "p1", igUserId: null, pageTokenEnc: sealSecret("tok", key) }) },
      klySocialPost: {
        findMany: () => [
          { sourceRef: "r1", platform: "facebook_reel:1", postId: "v1" },
          { sourceRef: "r2", platform: "facebook_reel:1", postId: "v2" },
        ],
      },
    });
    const fetchFn = async () => ({ ok: true, status: 200, json: async () => ({ data: [{ values: [{ value: 5 }] }] }) });
    const out = await reelInsightsTick({
      db: f.db,
      settings: { socialEnabled: true, socialHourEt: 10 },
      env: { ADS_TOKEN_KEY: key },
      now: new Date("2026-12-25T15:00:00Z"),
      fetch: fetchFn as never,
    });
    expect(out).toEqual({ measured: 2, unavailable: false });
    expect(f.of("adsEvent", "createMany")).toHaveLength(1);
  });

  it("spamCheckDomainTick still prunes stale KlyWarmupMessage rows when warmup is off", async () => {
    const f = fakeDb({
      klyWarmupMessage: { updateMany: () => ({ count: 0 }), deleteMany: () => ({ count: 0 }), groupBy: () => [] },
      outboundDomain: { findMany: () => [] },
    });
    await spamCheckDomainTick({
      db: f.db,
      settings: { warmupEnabled: false, warmupPerDay: 20, warmupGmailCap: 2, warmupReplyPct: 30, warmupPauseSpamPct: 20, warmupReadySpamPct: 5 } as never,
      boxes: [],
      now: new Date("2026-12-25T15:00:00Z"),
      rt: { lastHealthAt: 0 },
    });
    expect(f.of("klyWarmupMessage", "updateMany")).toHaveLength(1);
    expect(f.of("klyWarmupMessage", "deleteMany")).toHaveLength(1);
  });
});
