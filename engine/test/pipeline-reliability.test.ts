// Ad pipeline reliability (unit, no DB/browser): transient classification, snooze (no attempt spent, jittered
// exponential backoff, paid vs unpaid budgets), bonus-story source wait vs die, image-gen fallback, brandkit
// transient rethrow, paid QC rescue gate, and the paid claim tier.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { AdSpec } from "../../src/lib/ads/contracts";
import { ProviderUnavailableError, transientReason } from "../src/providers/errors";
import { snoozeJob, claimJobs, jittered, type ClaimedJob, PRIORITY_PLAN_BOOST } from "../src/queue/queue";
import { AGE_CAP, BONUS_FLOOR, FIRST_AD_BOOST, PAID_BOOST, QC_BOOST, START_BOOST } from "../src/queue/fairness";
import { runTransientBudget, SnoozeJobError, TRANSIENT_SNOOZES, withSnooze } from "../src/jobs/snooze";
import { PermanentJobError } from "../src/jobs/context";
import { JobAbortedError } from "../src/jobs/abort";
import { isMissingObject, STORY_SOURCE_WAIT, storySourceState } from "../src/jobs/render";
import { buildBrandKit, skipUnlessTransient } from "../src/jobs/brandkit";
import { generatedVisual } from "../src/render/static/index";
import { buildPalette } from "../src/render/static/color";
import { isTechnicalCheck, wantsPaidSafeFallback } from "../src/jobs/qc";
import { BONUS_PRIORITY } from "../src/jobs/trial-fill";
import { isPaidRunSync } from "../src/jobs/paid";
import type { Db } from "../src/db";

const httpErr = (status: number, msg = "boom") => Object.assign(new Error(msg), { $metadata: { httpStatusCode: status } });

describe("transientReason", () => {
  it("retries 5xx, 429, timeouts and network errors, including wrapped causes", () => {
    expect(transientReason(httpErr(503))).toBe("http 503");
    expect(transientReason(Object.assign(new Error("x"), { statusCode: 429 }))).toBe("http 429");
    expect(transientReason(new Error("Codex Image API (502) after 5 attempts: bad gateway"))).toBe("http 502");
    expect(transientReason(new TypeError("fetch failed", { cause: Object.assign(new Error("read"), { code: "ECONNRESET" }) }))).toBeTruthy();
    expect(transientReason(Object.assign(new Error("slow"), { name: "SlowDown" }))).toBe("SlowDown");
    expect(transientReason(Object.assign(new Error("x"), { $retryable: {} }))).toBeTruthy();
    expect(transientReason(new Error("wrapper", { cause: new Error("socket hang up") }))).toBeTruthy();
  });
  it("does not retry permanent errors, aborts or provider-unavailable (runner waits for those)", () => {
    expect(transientReason(httpErr(400, "Bad Request"))).toBeNull();
    expect(transientReason(httpErr(404, "NoSuchKey"))).toBeNull();
    expect(transientReason(new Error("OpenAI /responses (401): unauthorized"))).toBeNull();
    expect(transientReason(new Error("model output did not match schema after repair"))).toBeNull();
    expect(transientReason(Object.assign(new Error("timeout"), { name: "AbortError" }))).toBeNull();
    expect(transientReason(new ProviderUnavailableError("Codex usage limit"))).toBeNull();
  });
});

/** In-memory AdJob/AdRun/CreditLedger enough for snooze + budgets. */
function fakeDb(o: { priority?: number; run?: { isTrial: boolean; kind: string; workspaceId: string } | null; paidWs?: string[] } = {}) {
  const created: Array<Record<string, unknown>> = [];
  const db = {
    adJob: {
      findUnique: async () => ({ priority: o.priority ?? 0 }),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        created.push(data);
        return { id: `j${created.length}` };
      },
    },
    adRun: { findUnique: async () => o.run ?? null },
    creditLedger: { findFirst: async ({ where }: { where: { workspaceId: string } }) => ((o.paidWs ?? []).includes(where.workspaceId) ? { id: "l" } : null) },
  };
  return { db: db as unknown as Db, created };
}

const job = (payload: Record<string, unknown> = {}): ClaimedJob => ({ id: "j0", type: "render_static", runId: "r1", adId: "a1", workspaceId: "w1", payload, attempts: 1, maxAttempts: 3 });
const ctxOf = (db: Db, j: ClaimedJob, aborted = false) => {
  const ac = new AbortController();
  if (aborted) ac.abort();
  return { db, job: j, signal: ac.signal, now: () => new Date(0) };
};

describe("withSnooze / snoozeJob", () => {
  it("a transient error re-queues a fresh row (same priority, attempts untouched) with jittered exponential backoff", async () => {
    const { db, created } = fakeDb({ priority: 125 });
    const r = await withSnooze(ctxOf(db, job({ qcFeedback: "f", restarts: 2 })), async () => { throw httpErr(503); }, { random: () => 0.5 });
    expect(r).toMatchObject({ n: 1, inMs: 15_000 });
    expect(created).toHaveLength(1);
    const row = created[0]!;
    expect(row).toMatchObject({ type: "render_static", runId: "r1", adId: "a1", priority: 125, maxAttempts: 3 });
    expect(row.attempts).toBeUndefined(); // fresh row: attempts default 0, none spent
    expect(row.payload).toEqual({ qcFeedback: "f", transientSnoozes: 1, snoozedFrom: "j0" }); // crash counter not carried
    expect((row.runAt as Date).getTime()).toBe(15_000);
    // Backoff doubles per snooze and is jittered ±20%.
    const later = await withSnooze(ctxOf(db, job({ transientSnoozes: 3 })), async () => { throw httpErr(502); }, { random: () => 0 });
    expect(later).toMatchObject({ n: 4, inMs: Math.round(120_000 * 0.8) });
    expect(jittered(1000, () => 1)).toBe(1200);
    expect(jittered(0)).toBe(0);
  });

  it("paid runs get 12 transient snoozes, unpaid 5; then the error goes to the runner", async () => {
    expect(TRANSIENT_SNOOZES).toEqual({ unpaid: 5, paid: 12 });
    const paid = fakeDb({ run: { isTrial: false, kind: "standard", workspaceId: "w1" } }).db;
    const trialPaidWs = fakeDb({ run: { isTrial: true, kind: "standard", workspaceId: "w9" }, paidWs: ["w9"] }).db;
    const trial = fakeDb({ run: { isTrial: true, kind: "standard", workspaceId: "w1" } }).db;
    const gift = fakeDb({ run: { isTrial: false, kind: "gift", workspaceId: "w1" }, paidWs: ["w1"] }).db;
    expect(await runTransientBudget(paid, "r1")).toBe(12);
    expect(await runTransientBudget(trialPaidWs, "r1")).toBe(12); // $9 unlock on a trial pack
    expect(await runTransientBudget(trial, "r1")).toBe(5);
    expect(await runTransientBudget(gift, "r1")).toBe(5);
    const { db, created } = fakeDb();
    await expect(withSnooze(ctxOf(db, job({ transientSnoozes: 5 })), async () => { throw httpErr(503); }, { maxTransient: 5 })).rejects.toThrow("boom");
    expect(await withSnooze(ctxOf(db, job({ transientSnoozes: 5 })), async () => { throw httpErr(503); }, { maxTransient: 12 })).toMatchObject({ n: 6 });
    expect(created).toHaveLength(1);
  });

  it("never snoozes permanent errors, aborts or non-transient errors", async () => {
    const { db, created } = fakeDb();
    await expect(withSnooze(ctxOf(db, job()), async () => { throw new PermanentJobError("no spec"); })).rejects.toBeInstanceOf(PermanentJobError);
    await expect(withSnooze(ctxOf(db, job()), async () => { throw new JobAbortedError("x"); })).rejects.toBeInstanceOf(JobAbortedError);
    await expect(withSnooze(ctxOf(db, job(), true), async () => { throw httpErr(503); })).rejects.toThrow();
    await expect(withSnooze(ctxOf(db, job()), async () => { throw new Error("schema mismatch"); })).rejects.toThrow("schema mismatch");
    expect(created).toHaveLength(0);
    expect(await withSnooze(ctxOf(db, job()), async () => 7)).toBe(7);
  });

  it("snoozeJob keeps the job identity", async () => {
    const { db, created } = fakeDb({ priority: -3000 });
    await snoozeJob(db, job({ a: 1 }), 1000, { w: 1 }, "why", new Date(0));
    expect(created[0]).toMatchObject({ priority: -3000, payload: { a: 1, w: 1, snoozedFrom: "j0" }, lastError: "snoozed: why" });
  });
});

describe("bonus story source: wait vs die", () => {
  const img = [{ mime: "image/png", ratio: "4:5" }];
  it("uses a ready source with an image, waits while it renders or its files are being restored, dies only when it failed", () => {
    expect(storySourceState({ status: "ready", assets: img })).toBe("use");
    for (const status of ["planned", "rendering", "qc"]) expect(storySourceState({ status, assets: [] })).toBe("wait");
    expect(storySourceState({ status: "ready", assets: [] })).toBe("wait"); // swept, restore queued
    expect(storySourceState({ status: "ready", assets: [{ mime: "image/jpeg", ratio: "preview" }] })).toBe("wait");
    expect(storySourceState({ status: "failed_qc", assets: img })).toBe("gone");
    expect(storySourceState(null)).toBe("gone");
    expect(isMissingObject(Object.assign(new Error("x"), { name: "NoSuchKey" }))).toBe(true);
    expect(isMissingObject(httpErr(503))).toBe(false);
  });
  it("a waiting story snoozes for ~a day, then dies permanently", async () => {
    const { db, created } = fakeDb();
    const wait = () => { throw new SnoozeJobError("source has no image yet", STORY_SOURCE_WAIT); };
    expect(await withSnooze(ctxOf(db, job()), async () => wait())).toMatchObject({ n: 1 });
    expect(created[0]?.payload).toMatchObject({ storySourceWaits: 1 });
    await expect(withSnooze(ctxOf(db, job({ storySourceWaits: STORY_SOURCE_WAIT.max })), async () => wait())).rejects.toBeInstanceOf(PermanentJobError);
    let total = 0;
    for (let n = 1; n <= STORY_SOURCE_WAIT.max; n++) total += Math.min(STORY_SOURCE_WAIT.capMs, STORY_SOURCE_WAIT.baseMs * 2 ** (n - 1));
    expect(total).toBeGreaterThan(20 * 3600_000);
  });
});

describe("static image-generation fallback", () => {
  const spec = (generateImagery: boolean): AdSpec => ({
    index: 0, kind: "static", awareness: "problem_aware", angle: "a", hook: "h", headline: "Stop chasing invoices", body: "Send once.", cta: "Try it",
    claims: [], visual: { concept: "c", assetKeys: [], layout: "problem_scene", generateImagery },
  }) as AdSpec;
  const palette = buildPalette([]);
  const provider = (impl: () => Promise<unknown>) => ({ image: impl }) as never;
  it("a failed generation renders without the image instead of failing the ad", async () => {
    const usage: never[] = [];
    const r = await generatedVisual(provider(async () => { throw new Error("Codex Image API (502) after 5 attempts"); }), spec(true), palette, ["4:5"], usage);
    expect(r.generated).toBeNull();
    expect(r.imageError).toContain("502");
  });
  it("uses the image when generation works, skips it when not asked, rethrows on abort", async () => {
    const usage: unknown[] = [];
    const ok = await generatedVisual(provider(async () => ({ png: Buffer.from("png"), width: 1, height: 1, usage: { costMicros: 5, latencyMs: 1 } })), spec(true), palette, ["4:5"], usage as never);
    expect(ok.generated?.generated).toBe(true);
    expect(usage).toHaveLength(1);
    expect(await generatedVisual(provider(async () => { throw new Error("never"); }), spec(false), palette, ["4:5"], [])).toEqual({ generated: null });
    const ac = new AbortController();
    ac.abort();
    await expect(generatedVisual(provider(async () => { throw new Error("aborted"); }), spec(true), palette, ["4:5"], [], ac.signal)).rejects.toThrow("aborted");
  });
});

describe("brandkit storage errors", () => {
  const profile = { name: "Acme", colors: [{ hex: "#112233", role: "primary" }], fonts: [], logoKey: "ws/w1/brand/logo.png", assets: [{ key: "ws/w1/brand/a.jpg", sourceUrl: "https://acme.test/", width: 10, height: 10 }] };
  const storage = (err: unknown) => ({ get: async () => { throw err; } }) as never;
  it("skips a file that is really gone, rethrows a transient error so the render retries", async () => {
    expect(skipUnlessTransient(httpErr(404))).toBeNull();
    expect(() => skipUnlessTransient(httpErr(503))).toThrow();
    const dir = await mkdtemp(path.join(os.tmpdir(), "bk-"));
    try {
      const kit = await buildBrandKit(storage(Object.assign(new Error("gone"), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } })), dir, { extraction: null, profile }, []);
      expect(kit.logoPath).toBeNull();
      expect(kit.assets).toEqual([]);
      await expect(buildBrandKit(storage(Object.assign(new Error("Please reduce your request rate."), { name: "SlowDown", $metadata: { httpStatusCode: 503 } })), dir, { extraction: null, profile }, [])).rejects.toThrow("reduce");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("brandkit: logo the run's QC rejected", () => {
  it("uses the brand-name wordmark (no logo file) for the rejected key only", async () => {
    const profile = { name: "Acme", colors: [], fonts: [], logoKey: "ws/w1/brand/logo.png", assets: [] };
    const dir = await mkdtemp(path.join(os.tmpdir(), "bk-"));
    try {
      // Fetching would throw a transient error: proves the rejected logo is never even read.
      const kit = await buildBrandKit({ get: async () => { throw httpErr(503); } } as never, dir, { extraction: { rejectedLogoKey: "ws/w1/brand/logo.png" }, profile }, []);
      expect(kit.logoPath).toBeNull();
      expect(kit.brandName).toBe("Acme");
      await expect(buildBrandKit({ get: async () => { throw httpErr(503); } } as never, dir, { extraction: { rejectedLogoKey: "ws/w1/brand/old.png" }, profile }, [])).rejects.toThrow();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("paid QC rescue gate", () => {
  const f = (name: string) => ({ name, pass: false });
  it("rescues a paid static that failed only vision/creative checks, once", () => {
    const base = { paid: true, kind: "static", locked: false, alreadyRescued: false, failed: [f("vision_image_relevant"), f("vision_offer_clear")] };
    expect(wantsPaidSafeFallback(base)).toBe(true);
    expect(wantsPaidSafeFallback({ ...base, paid: false })).toBe(false); // trials keep their own fill path
    expect(wantsPaidSafeFallback({ ...base, alreadyRescued: true })).toBe(false);
    expect(wantsPaidSafeFallback({ ...base, kind: "motion" })).toBe(false);
    expect(wantsPaidSafeFallback({ ...base, locked: true })).toBe(false);
    expect(wantsPaidSafeFallback({ ...base, failed: [] })).toBe(false);
  });
  it("never rescues a render that fails technical checks (dims/size/file/duration)", () => {
    for (const n of ["dims_4:5", "size_1:1", "file_9:16", "duration_9:16"]) {
      expect(isTechnicalCheck(n)).toBe(true);
      expect(wantsPaidSafeFallback({ paid: true, kind: "static", locked: false, alreadyRescued: false, failed: [f("vision_one_idea"), f(n)] })).toBe(false);
    }
    expect(isTechnicalCheck("vision_no_cut_text")).toBe(false); // cut text: re-rendered in a safe layout, then QC'd again
  });
  it("paid rule: paid runs and trials of paid workspaces; gift/nurture never", () => {
    expect(isPaidRunSync({ isTrial: false, kind: "standard" }, false)).toBe(true);
    expect(isPaidRunSync({ isTrial: true, kind: "standard" }, true)).toBe(true);
    expect(isPaidRunSync({ isTrial: true, kind: "standard" }, false)).toBe(false);
    expect(isPaidRunSync({ isTrial: false, kind: "nurture" }, true)).toBe(false);
  });
});

describe("claimJobs paid tier (mocked SQL)", () => {
  it("adds PAID_BOOST in ORDER BY for paid work, which outranks every other boost a trial job can get", async () => {
    let sql = "";
    let values: unknown[] = [];
    const db = { $queryRaw: async (strings: TemplateStringsArray, ...v: unknown[]) => { sql = strings.join("?"); values = v; return []; } } as unknown as Db;
    await claimJobs(db, "w", ["render_static", "qc"], 2);
    expect(sql).toMatch(/ORDER BY \(\s*c\.priority\s*-- Paid tier/);
    expect(sql).toContain('"CreditLedger" l WHERE l."workspaceId" = (SELECT COALESCE(k."parentWorkspaceId", k.id) FROM "AdsWorkspace" k WHERE k.id = pr."workspaceId")');
    expect(values).toContain(PAID_BOOST);
    expect(values).toContain(BONUS_FLOOR);
    // A trial job with every boost and max engine priority still sorts below a bare paid job.
    const bestUnpaid = 150 + START_BOOST + QC_BOOST + FIRST_AD_BOOST + AGE_CAP + PRIORITY_PLAN_BOOST;
    expect(PAID_BOOST + 0).toBeGreaterThan(bestUnpaid);
    // Bonus work is never in the paid tier.
    expect(BONUS_PRIORITY).toBeLessThanOrEqual(BONUS_FLOOR);
  });
});
