// "Make this ad editable" routes: who may call them, what they refuse, and exactly what lands on the queue.
// Real routes + real workspace guard + real edit-server/convert-server; mocked: the database, the signed-in user, entitlement.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  user: null as { id: string } | null,
  ads: {} as Record<string, Row>,
  members: new Set<string>(),
  access: { allowed: true, reason: "subscription" } as { allowed: boolean; reason: string },
  flag: true as boolean | null, // null = no row
  jobs: [] as Row[],
  locks: 0,
  accessCalls: [] as string[],
}));

vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn(async () => h.user) }));
vi.mock("@/lib/ads/edit-access", () => ({ canEditAds: vi.fn(async (ws: string) => { h.accessCalls.push(ws); return h.access; }) }));
vi.mock("@/lib/prisma", () => {
  const adJob = {
    findMany: vi.fn(async ({ where, take }: { where: { adId: string; type: string; status: { in: string[] }; createdAt: { gte: Date } }; take: number }) =>
      h.jobs
        .filter((j) => j.adId === where.adId && j.type === where.type && where.status.in.includes(j.status as string) && (j.createdAt as Date) >= where.createdAt.gte)
        .sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime())
        .slice(0, take)),
    count: vi.fn(async ({ where }: { where: { type: string; workspaceId: string; createdAt: { gte: Date } } }) =>
      h.jobs.filter((j) => j.type === where.type && j.workspaceId === where.workspaceId && (j.createdAt as Date) >= where.createdAt.gte).length),
    findFirst: vi.fn(async ({ where }: { where: Row }) => h.jobs.find((j) => (Object.keys(where) as string[]).every((k) => j[k] === where[k])) ?? null),
    create: vi.fn(async ({ data }: { data: Row }) => {
      const row = { id: `job${h.jobs.length + 1}`, status: "queued", attempts: 0, result: null, createdAt: new Date(), ...data };
      h.jobs.push(row);
      return { id: row.id };
    }),
  };
  const prisma = {
    ad: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (h.ads[where.id] ? { ...h.ads[where.id] } : null)) },
    adsWorkspaceMember: {
      findUnique: vi.fn(async ({ where }: { where: { workspaceId_userId: { workspaceId: string; userId: string } } }) => {
        const { workspaceId, userId } = where.workspaceId_userId;
        return h.members.has(`${workspaceId}:${userId}`) ? { role: "owner", workspace: { id: workspaceId, adsPlan: "growth", subscriptionStatus: "active" } } : null;
      }),
    },
    adsFeatureFlag: { findUnique: vi.fn(async () => (h.flag === null ? null : { enabled: h.flag })) },
    adJob,
    $executeRaw: vi.fn(async () => { h.locks++; return 1; }),
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma)),
  };
  return { prisma };
});

import { CONVERT_DAILY_LIMIT_PER_WORKSPACE, CONVERT_ERROR_TEXT, CONVERT_PASS_LIMIT, CONVERT_JOB_PRIORITY, CONVERT_JOB_TYPE, buildConvertJobPayload, convertFail, convertOk, parseConvertJobPayload } from "@/lib/ads/convert-contract";
import { EDIT_LOCKED_MESSAGE } from "@/lib/ads/edit-server";
import { GET as availableGet, POST as makeEditablePost } from "../make-editable/route";
import { GET as jobGet } from "../convert-jobs/[jobId]/route";

const SPEC = { headline: "Fresh bread daily", body: "Baked at 5am.", cta: "Order now", visual: { layout: "minimal_type", assetKeys: [] as string[] } };
const flatBrief = (extra: Row = {}) => ({ render: { path: "composed" }, spec: SPEC, ...extra });
const adRow = (over: Row = {}): Row => ({
  id: "ad1", runId: "run1", workspaceId: "ws1", kind: "static", status: "ready",
  headline: "Fresh bread daily", body: "Baked at 5am.", cta: "Order now", visualBrief: flatBrief(), ...over,
});
const ctx = (id = "ad1") => ({ params: Promise.resolve({ id }) });
const jobCtx = (id: string, jobId: string) => ({ params: Promise.resolve({ id, jobId }) });
const post = (id = "ad1") => makeEditablePost(new Request("https://komendly.com/x", { method: "POST" }), ctx(id));
const get = (id = "ad1") => availableGet(new Request("https://komendly.com/x"), ctx(id));
const job = (over: Row = {}): Row => ({ id: "jx", type: CONVERT_JOB_TYPE, adId: "ad1", workspaceId: "ws1", status: "queued", attempts: 0, maxAttempts: 2, result: null, createdAt: new Date(), payload: {}, ...over });

beforeEach(() => {
  h.user = { id: "u1" };
  h.ads = { ad1: adRow(), foreign: adRow({ id: "foreign", workspaceId: "ws2" }) };
  h.members = new Set(["ws1:u1"]);
  h.access = { allowed: true, reason: "subscription" };
  h.flag = true;
  h.jobs = []; h.locks = 0; h.accessCalls = [];
});

describe("POST /api/ads/ads/[id]/make-editable", () => {
  it("refuses a visitor who is not signed in (401) and queues nothing", async () => {
    h.user = null;
    const res = await post();
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe("unauthenticated");
    expect(h.jobs).toHaveLength(0);
  });

  it("answers 404 for another workspace's ad, exactly like an unknown id", async () => {
    const foreign = await post("foreign");
    const unknown = await post("nope");
    expect(foreign.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(await foreign.json()).toEqual(await unknown.json());
    h.members = new Set(["ws2:u1"]);
    expect((await post()).status).toBe(404);
    expect(h.jobs).toHaveLength(0);
  });

  it("flag off (or no row): 404 'not available', nothing queued, entitlement never asked", async () => {
    for (const flag of [false, null]) {
      h.flag = flag;
      const res = await post();
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({ code: "not_available", error: "This isn't available yet." });
    }
    expect(h.jobs).toHaveLength(0);
    expect(h.accessCalls).toHaveLength(0);
  });

  it("a workspace without editing access gets 402 (canEditAds), a paywall hint and no queue write", async () => {
    h.access = { allowed: false, reason: "none" };
    const res = await post();
    expect(res.status).toBe(402);
    expect(await res.json()).toMatchObject({ code: "edit_locked", error: EDIT_LOCKED_MESSAGE, reason: "none", upgradeUrl: "/ads/pricing" });
    expect(h.accessCalls).toEqual(["ws1"]);
    expect(h.jobs).toHaveLength(0);
  });

  it("refuses an ad that is already editable, a motion ad and an ad that is not ready, with plain words", async () => {
    h.ads.ad1 = adRow({ visualBrief: { render: { path: "template" }, spec: SPEC } });
    let res = await post();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "not_flat", error: CONVERT_ERROR_TEXT.not_flat });
    h.ads.ad1 = adRow({ kind: "motion" });
    res = await post();
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("not_flat");
    h.ads.ad1 = adRow({ status: "rendering" });
    res = await post();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "not_ready", error: CONVERT_ERROR_TEXT.not_ready });
    expect(h.jobs).toHaveLength(0);
  });

  it("one conversion in flight per ad: 409 busy with the running jobId; a finished or stale one doesn't block", async () => {
    h.jobs.push(job({ id: "jrun", status: "running" }));
    let res = await post();
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "busy", jobId: "jrun", error: CONVERT_ERROR_TEXT.busy });
    expect(h.jobs).toHaveLength(1);
    // finished with a plain failure on a "failed" row: not in flight
    h.jobs = [job({ id: "jdone", status: "failed", attempts: 1, result: convertFail("text_left") })];
    res = await post();
    expect(res.status).toBe(200);
    // older than the in-flight window: a lost worker can't lock the ad for good
    h.jobs = [job({ id: "jold", status: "running", createdAt: new Date(Date.now() - 60 * 60 * 1000) })];
    expect((await post()).status).toBe(200);
  });

  it("daily limit per workspace: the 11th in 24 h is 429 and queues nothing; other workspaces and older jobs don't count", async () => {
    const day = Date.now() - 2 * 3_600_000;
    h.jobs = Array.from({ length: CONVERT_DAILY_LIMIT_PER_WORKSPACE }, (_, i) => job({ id: `d${i}`, adId: `other${i}`, status: "succeeded", createdAt: new Date(day) }));
    const res = await post();
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ code: "daily_limit", error: CONVERT_ERROR_TEXT.daily_limit });
    expect(h.jobs).toHaveLength(CONVERT_DAILY_LIMIT_PER_WORKSPACE);
    h.jobs = [
      ...Array.from({ length: CONVERT_DAILY_LIMIT_PER_WORKSPACE - 1 }, (_, i) => job({ id: `d${i}`, adId: `other${i}`, status: "succeeded", createdAt: new Date(day) })),
      ...Array.from({ length: 5 }, (_, i) => job({ id: `f${i}`, adId: `x${i}`, workspaceId: "ws2", createdAt: new Date(day) })),
      job({ id: "old", adId: "oldad", status: "succeeded", createdAt: new Date(Date.now() - 25 * 3_600_000) }),
    ];
    expect((await post()).status).toBe(200); // 9 of ours in the window: one more is allowed
  });

  it("editor pass only (no plan): 20 conversions over its 30 days, then 429 pass_limit; a plan is not held to that", async () => {
    const days = (n: number) => new Date(Date.now() - n * 24 * 3_600_000);
    const mk = (n: number) => Array.from({ length: n }, (_, i) => job({ id: `p${i}`, adId: `other${i}`, status: "succeeded", createdAt: days(2 + (i % 20)) }));
    h.access = { allowed: true, reason: "pass" };
    h.jobs = mk(CONVERT_PASS_LIMIT);
    const res = await post();
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ code: "pass_limit", error: CONVERT_ERROR_TEXT.pass_limit });
    expect(h.jobs).toHaveLength(CONVERT_PASS_LIMIT);
    h.jobs = mk(CONVERT_PASS_LIMIT - 1);
    expect((await post()).status).toBe(200); // 19 used: one more is allowed
    h.jobs = [...mk(CONVERT_PASS_LIMIT), ...[]].map((j) => ({ ...j, createdAt: days(31) })); // all older than the 30-day period
    expect((await post()).status).toBe(200);
    h.access = { allowed: true, reason: "subscription" };
    h.jobs = mk(CONVERT_PASS_LIMIT);
    expect((await post()).status).toBe(200); // plans keep only the daily cap
  });

  it("happy path: queues one convert_flat job at high priority and the payload is exactly what the contract builder makes", async () => {
    const res = await post();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { jobId: string; convertId: string };
    expect(Object.keys(body).sort()).toEqual(["convertId", "jobId"]);
    expect(h.jobs).toHaveLength(1);
    const row = h.jobs[0]!;
    expect(row).toMatchObject({ id: body.jobId, type: "convert_flat", runId: "run1", adId: "ad1", workspaceId: "ws1", priority: CONVERT_JOB_PRIORITY, maxAttempts: 2 });
    expect(row.payload).toEqual(buildConvertJobPayload({ adId: "ad1", convertId: body.convertId, requestedBy: "u1" }));
    expect(parseConvertJobPayload(row.payload)).toEqual({ adId: "ad1", convertId: body.convertId, requestedBy: "u1" });
    expect(body.convertId).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(h.locks).toBe(1); // checked and inserted under the per-ad lock
  });

  it("two taps in a row: the second one finds the first (busy), so one job only", async () => {
    const a = await post();
    const b = await post();
    expect(a.status).toBe(200);
    expect(b.status).toBe(409);
    expect((await b.json()).jobId).toBe(((await a.json()) as { jobId: string }).jobId);
    expect(h.jobs).toHaveLength(1);
  });
});

describe("GET /api/ads/ads/[id]/make-editable (does the card show?)", () => {
  it("true only when the flag is on and the ad is a ready flat still; the signed-out and foreign cases are refused like everywhere", async () => {
    expect(await (await get()).json()).toEqual({ available: true });
    h.flag = false;
    expect(await (await get()).json()).toEqual({ available: false });
    h.flag = true;
    h.ads.ad1 = adRow({ visualBrief: { render: { path: "template" }, spec: SPEC } });
    expect(await (await get()).json()).toEqual({ available: false });
    h.user = null;
    expect((await get()).status).toBe(401);
    h.user = { id: "u1" };
    expect((await get("foreign")).status).toBe(404);
  });
});

describe("GET /api/ads/ads/[id]/convert-jobs/[jobId]", () => {
  const call = (id = "ad1", jobId = "j1") => jobGet(new Request("https://komendly.com/x"), jobCtx(id, jobId));
  it("401 signed out; 404 for another workspace's ad or a job that isn't this ad's conversion", async () => {
    h.jobs.push(job({ id: "j1" }), job({ id: "jedit", type: "edit_static" }), job({ id: "jother", adId: "foreign", workspaceId: "ws2" }));
    h.user = null;
    expect((await call()).status).toBe(401);
    h.user = { id: "u1" };
    expect((await call("foreign", "jother")).status).toBe(404);
    expect((await call("ad1", "jedit")).status).toBe(404); // an edit job is not a conversion
    expect((await call("ad1", "jother")).status).toBe(404);
    expect((await call("ad1", "missing")).status).toBe(404);
  });
  it("queued / running / done / failed in plain words, never cached", async () => {
    h.jobs.push(job({ id: "j1" }));
    let res = await call();
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ state: "queued" });
    h.jobs[0]!.status = "running";
    expect(await (await call()).json()).toEqual({ state: "running" });
    h.jobs[0]!.status = "succeeded";
    h.jobs[0]!.result = convertOk(2, "c1");
    expect(await (await call()).json()).toEqual({ state: "done", result: { ok: true, convertId: "c1", version: 2 } });
    h.jobs[0]!.result = convertFail("erase_failed", "c1");
    res = await call();
    expect(await res.json()).toEqual({ state: "failed", result: { ok: false, convertId: "c1", code: "erase_failed", message: "We couldn't clean this one up. Nothing was changed." }, error: "We couldn't clean this one up. Nothing was changed." });
    // a dead job with no result is still a plain failure, not a stack trace
    h.jobs[0]!.status = "dead"; h.jobs[0]!.attempts = 2; h.jobs[0]!.result = null;
    expect(await (await call()).json()).toMatchObject({ state: "failed", error: CONVERT_ERROR_TEXT.erase_failed });
  });
  it("is not behind the flag: a started conversion can always be followed", async () => {
    h.flag = false;
    h.jobs.push(job({ id: "j1" }));
    expect((await call()).status).toBe(200);
  });
});
