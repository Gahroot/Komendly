// GET/POST /api/ads/brands/[id]/refresh: who may ask, what gets queued (one job per website at a time), the limits, and what comes back.
// Real route + real workspace guard + real brand-refresh-server; mocked: the database, the signed-in user, the rate limiter.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  user: null as { id: string } | null,
  brands: {} as Record<string, Row>,
  members: new Set<string>(),
  plan: "free" as string,
  rateKeys: [] as string[],
  rateFailKey: null as string | null,
  jobs: [] as Row[],
  lastRead: [] as Array<{ id: string; at: Date }>,
  locks: 0,
  other: [] as string[],
}));

vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn(async () => h.user) }));
vi.mock("@/lib/ads/abuse", () => ({ rateLimit: vi.fn(async (key: string) => { h.rateKeys.push(key); return !(h.rateFailKey && key.startsWith(h.rateFailKey)); }) }));
vi.mock("@/lib/prisma", () => {
  const adJob = {
    findMany: vi.fn(async ({ where, take }: { where: { type: string; workspaceId: string; payload: { equals: string } }; take: number }) =>
      h.jobs.filter((j) => j.type === where.type && j.workspaceId === where.workspaceId && (j.payload as { brandId: string }).brandId === where.payload.equals).sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime()).slice(0, take)),
    create: vi.fn(async ({ data }: { data: Row }) => {
      const row = { id: `job${h.jobs.length + 1}`, status: "queued", attempts: 0, result: null, finishedAt: null, createdAt: new Date(), ...data };
      h.jobs.push(row);
      return { id: row.id };
    }),
  };
  const prisma = {
    brandProfile: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => h.brands[where.id] ?? null),
      findFirst: vi.fn(async ({ where }: { where: { id: string; workspaceId: string } }) => (h.brands[where.id]?.workspaceId === where.workspaceId ? h.brands[where.id] : null)),
    },
    adsWorkspaceMember: {
      findUnique: vi.fn(async ({ where }: { where: { workspaceId_userId: { workspaceId: string; userId: string } } }) => {
        const { workspaceId, userId } = where.workspaceId_userId;
        return h.members.has(`${workspaceId}:${userId}`) ? { role: "member", workspace: { id: workspaceId, adsPlan: h.plan, subscriptionStatus: "none" } } : null;
      }),
    },
    adJob,
    adRun: { create: vi.fn(async () => { h.other.push("adRun.create"); }) },
    creditLedger: { create: vi.fn(async () => { h.other.push("creditLedger.create"); }) },
    $queryRaw: vi.fn(async () => h.lastRead),
    $executeRaw: vi.fn(async () => { h.locks++; return 1; }),
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma)),
  };
  return { prisma };
});

import { BRAND_REFRESH_JOB_PRIORITY, BRAND_REFRESH_JOB_TYPE, BRAND_REFRESH_MAX_ATTEMPTS, parseBrandRefreshPayload } from "@/lib/ads/brand-refresh-contract";
import { GET, POST } from "../route";

const ctx = (id = "b1") => ({ params: Promise.resolve({ id }) });
const req = (method: string) => new Request("https://komendly.com/x", { method });
const okResult = { ok: true, refreshId: "r1", changed: [{ field: "facts", label: "3 new facts" }], kept: [{ field: "mainOffer", label: "offer" }], unchanged: false, readAt: "2026-12-01T12:00:00.000Z" };
const job = (over: Row = {}): Row => ({ id: `old${h.jobs.length}`, type: BRAND_REFRESH_JOB_TYPE, workspaceId: "ws1", payload: { brandId: "b1", refreshId: "r0", requestedBy: "u1" }, status: "succeeded", attempts: 1, maxAttempts: 2, result: null, finishedAt: new Date(), createdAt: new Date(), ...over });

beforeEach(() => {
  h.user = { id: "u1" };
  h.brands = { b1: { id: "b1", workspaceId: "ws1" }, foreign: { id: "foreign", workspaceId: "ws2" } };
  h.members = new Set(["ws1:u1"]);
  h.plan = "free";
  h.rateKeys = []; h.rateFailKey = null; h.jobs = []; h.lastRead = []; h.locks = 0; h.other = [];
});

describe("POST refresh", () => {
  it("queues one low-priority job for this website, free account included, and says pending", async () => {
    const res = await POST(req("POST"), ctx());
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toMatchObject({ state: "pending", lastReadAt: null });
    expect(h.jobs).toHaveLength(1);
    expect(h.jobs[0]).toMatchObject({ type: BRAND_REFRESH_JOB_TYPE, workspaceId: "ws1", priority: BRAND_REFRESH_JOB_PRIORITY, maxAttempts: BRAND_REFRESH_MAX_ATTEMPTS });
    expect(h.jobs[0]).not.toHaveProperty("runId"); // not an ad run
    expect(parseBrandRefreshPayload(h.jobs[0]!.payload)).toMatchObject({ brandId: "b1", requestedBy: "u1" });
    expect(h.rateKeys).toEqual(["brand_refresh:b1", "brand_refresh_ws:ws1"]);
    expect(h.locks).toBe(1);
    expect(h.other).toEqual([]); // no ad run, no credit rows
    expect(BRAND_REFRESH_JOB_PRIORITY).toBeLessThan(10); // below paid run jobs
  });
  it("follows the job already running instead of queuing another or counting against the limits", async () => {
    await POST(req("POST"), ctx());
    h.rateKeys = [];
    expect((await (await POST(req("POST"), ctx())).json()).state).toBe("pending");
    expect((await (await POST(req("POST"), ctx())).json()).state).toBe("pending");
    expect(h.jobs).toHaveLength(1);
    expect(h.rateKeys).toEqual([]);
  });
  it("a job that was lost long ago no longer blocks asking again", async () => {
    h.jobs.push(job({ status: "running", createdAt: new Date(Date.now() - 16 * 60 * 1000), result: null }));
    expect((await (await POST(req("POST"), ctx())).json()).state).toBe("pending");
    expect(h.jobs).toHaveLength(2);
  });
  it("starts a new read after a finished one", async () => {
    h.jobs.push(job({ result: okResult }));
    const body = await (await POST(req("POST"), ctx())).json();
    expect(body.state).toBe("pending");
    expect(h.jobs).toHaveLength(2);
  });
  it("answers 429 in plain words and queues nothing past 3 a day for one website", async () => {
    h.rateFailKey = "brand_refresh:";
    const res = await POST(req("POST"), ctx());
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body.code).toBe("rate_limited");
    expect(body.error).toMatch(/updated this website/);
    expect(body.error).not.toMatch(/rate|limit|429/i);
    expect(h.jobs).toHaveLength(0);
  });
  it("answers 429 in plain words past 10 a day for the whole workspace", async () => {
    h.rateFailKey = "brand_refresh_ws:";
    const res = await POST(req("POST"), ctx());
    expect(res.status).toBe(429);
    expect((await res.json()).error).toMatch(/Try again tomorrow/);
    expect(h.jobs).toHaveLength(0);
  });
  it("is only for members: visitors 401, other workspaces' brands 404, unknown brands 404, and nothing is queued", async () => {
    h.user = null;
    expect((await POST(req("POST"), ctx())).status).toBe(401);
    h.user = { id: "u1" };
    expect((await POST(req("POST"), ctx("foreign"))).status).toBe(404);
    expect((await POST(req("POST"), ctx("nope"))).status).toBe(404);
    h.user = { id: "stranger" };
    expect((await POST(req("POST"), ctx())).status).toBe(404); // signed in, but not in this brand's workspace
    expect(h.jobs).toHaveLength(0);
    expect(h.rateKeys).toEqual([]);
  });
});

describe("GET refresh", () => {
  it("none when nothing was asked, and it never queues", async () => {
    const res = await GET(req("GET"), ctx());
    expect(await res.json()).toEqual({ state: "none", lastReadAt: null });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(h.jobs).toHaveLength(0);
  });
  it("pending while the job is waiting or running", async () => {
    h.jobs.push(job({ status: "queued" }));
    expect((await (await GET(req("GET"), ctx())).json()).state).toBe("pending");
    h.jobs[0]!.status = "running";
    expect((await (await GET(req("GET"), ctx())).json()).state).toBe("pending");
  });
  it("pending while a failed attempt waits for its retry, failed once the retries are used up", async () => {
    h.jobs.push(job({ status: "failed", attempts: 1, maxAttempts: 2 }));
    expect((await (await GET(req("GET"), ctx())).json()).state).toBe("pending");
    h.jobs[0]!.status = "dead";
    h.jobs[0]!.attempts = 2;
    const body = await (await GET(req("GET"), ctx())).json();
    expect(body.state).toBe("failed");
    expect(body.result).toMatchObject({ ok: false, code: "failed" });
    expect(body.result.message).toMatch(/as you left it/);
  });
  it("done with the changed and kept lists, and the last-read date from a successful read", async () => {
    h.jobs.push(job({ result: okResult }));
    h.lastRead = [{ id: "b1", at: new Date("2026-12-01T12:00:00Z") }];
    const body = await (await GET(req("GET"), ctx())).json();
    expect(body.state).toBe("done");
    expect(body.result).toEqual(okResult);
    expect(body.lastReadAt).toBe("2026-12-01T12:00:00.000Z");
  });
  it("failed with the plain reason the engine wrote; the last-read date is not moved by a failure", async () => {
    h.jobs.push(job({ result: { ok: false, refreshId: "r1", code: "site_unreachable", message: "We couldn't open brightsmile.com. Your profile is as you left it." } }));
    const body = await (await GET(req("GET"), ctx())).json();
    expect(body).toMatchObject({ state: "failed", lastReadAt: null, result: { ok: false, code: "site_unreachable" } });
  });
  it("takes the newest of several reads for the date", async () => {
    h.lastRead = [{ id: "b1", at: new Date("2026-11-01T00:00:00Z") }, { id: "b1", at: new Date("2026-11-20T00:00:00Z") }];
    expect((await (await GET(req("GET"), ctx())).json()).lastReadAt).toBe("2026-11-20T00:00:00.000Z");
  });
  it("only reports other people's jobs to nobody: foreign brand 404, visitor 401", async () => {
    h.jobs.push(job({ result: okResult }));
    expect((await GET(req("GET"), ctx("foreign"))).status).toBe(404);
    h.user = null;
    expect((await GET(req("GET"), ctx())).status).toBe(401);
  });
});
