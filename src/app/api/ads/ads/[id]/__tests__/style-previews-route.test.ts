// GET/POST /api/ads/ads/[id]/style-previews: who may ask, what gets queued (one job per ad and edit version), and what comes back.
// Real routes + real workspace guard + real edit-server; mocked: the database, the signed-in user, storage, entitlement, rate limiter.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  user: null as { id: string } | null,
  ads: {} as Record<string, Row>,
  members: new Set<string>(),
  access: { allowed: true, reason: "subscription" } as { allowed: boolean; reason: string },
  rateOk: true,
  rateKeys: [] as string[],
  jobs: [] as Row[],
  locks: 0,
}));

vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn(async () => h.user) }));
vi.mock("@/lib/ads/edit-access", () => ({ canEditAds: vi.fn(async () => h.access) }));
vi.mock("@/lib/ads/abuse", () => ({ rateLimit: vi.fn(async (key: string) => { h.rateKeys.push(key); return h.rateOk; }) }));
vi.mock("@/lib/ads/storage", () => ({ presignGet: vi.fn(async (key: string, o: { seconds?: number } = {}) => `https://signed.example/${key}?s=${o.seconds ?? 0}`) }));
vi.mock("@/lib/prisma", () => {
  const adJob = {
    findMany: vi.fn(async ({ where, take }: { where: { adId: string; type: string }; take: number }) =>
      h.jobs.filter((j) => j.adId === where.adId && j.type === where.type).sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime()).slice(0, take)),
    create: vi.fn(async ({ data }: { data: Row }) => {
      const row = { id: `job${h.jobs.length + 1}`, status: "queued", attempts: 0, result: null, createdAt: new Date(), ...data };
      h.jobs.push(row);
      return { id: row.id };
    }),
  };
  const prisma = {
    ad: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => h.ads[where.id] ?? null) },
    adsWorkspaceMember: {
      findUnique: vi.fn(async ({ where }: { where: { workspaceId_userId: { workspaceId: string; userId: string } } }) => {
        const { workspaceId, userId } = where.workspaceId_userId;
        return h.members.has(`${workspaceId}:${userId}`) ? { role: "owner", workspace: { id: workspaceId, adsPlan: "growth", subscriptionStatus: "active" } } : null;
      }),
    },
    adJob,
    $executeRaw: vi.fn(async () => { h.locks++; return 1; }),
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma)),
  };
  return { prisma };
});

import { parseStylePreviewPayload, STYLE_PREVIEW_JOB_PRIORITY, STYLE_PREVIEW_JOB_TYPE } from "@/lib/ads/edit-contract";
import { STYLE_PREVIEW_RATE } from "@/lib/ads/edit-server";
import { GET, POST } from "../style-previews/route";

const SPEC = { headline: "Fresh bread daily", body: "Baked at 5am.", cta: "Order now", visual: { layout: "minimal_type", assetKeys: [] as string[] } };
const adRow = (over: Row = {}): Row => ({ id: "ad1", runId: "run1", workspaceId: "ws1", kind: "static", status: "ready", headline: "Fresh bread daily", body: "Baked at 5am.", cta: "Order now", visualBrief: { render: { path: "template" }, spec: SPEC, editVersion: 2 }, ...over });
const ctx = (id = "ad1") => ({ params: Promise.resolve({ id }) });
const req = (method: string) => new Request("https://komendly.com/x", { method });
const okResult = (version: number, keys = ["ws/ws1/runs/run1/ads/ad1/style-v2-quote_thought.jpg"]) => ({ ok: true, previewId: "p", version, ratio: "4:5", layouts: keys.map((key, i) => ({ id: i === 0 ? "quote_thought" : `l${i}`, key })) });
const job = (over: Row = {}): Row => ({ id: `old${h.jobs.length}`, adId: "ad1", type: STYLE_PREVIEW_JOB_TYPE, status: "succeeded", attempts: 1, maxAttempts: 2, result: null, createdAt: new Date(), ...over });

beforeEach(() => {
  h.user = { id: "u1" };
  h.ads = { ad1: adRow(), foreign: adRow({ id: "foreign", workspaceId: "ws2" }) };
  h.members = new Set(["ws1:u1"]);
  h.access = { allowed: true, reason: "subscription" };
  h.rateOk = true; h.rateKeys = []; h.jobs = []; h.locks = 0;
});

describe("POST style-previews", () => {
  it("queues one low-priority job for an ad with no previews yet and says pending", async () => {
    const res = await POST(req("POST"), ctx());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ state: "pending", tiles: [] });
    expect(h.jobs).toHaveLength(1);
    expect(h.jobs[0]).toMatchObject({ type: STYLE_PREVIEW_JOB_TYPE, adId: "ad1", runId: "run1", workspaceId: "ws1", priority: STYLE_PREVIEW_JOB_PRIORITY, maxAttempts: 2 });
    expect(parseStylePreviewPayload(h.jobs[0]!.payload)).toMatchObject({ adId: "ad1", requestedBy: "u1" });
    expect(h.rateKeys).toEqual(["ad_style_previews:ws1"]);
    expect(STYLE_PREVIEW_JOB_PRIORITY).toBeLessThan(100); // below paid renders
  });
  it("follows the job it already queued instead of queuing another", async () => {
    await POST(req("POST"), ctx());
    await POST(req("POST"), ctx());
    expect((await (await POST(req("POST"), ctx())).json()).state).toBe("pending");
    expect(h.jobs).toHaveLength(1);
  });
  it("returns the pictures (signed links) once a job for this edit version has finished", async () => {
    h.jobs.push(job({ result: okResult(2) }));
    const body = await (await POST(req("POST"), ctx())).json();
    expect(body).toEqual({ state: "ready", ratio: "4:5", tiles: [{ layout: "quote_thought", url: "https://signed.example/ws/ws1/runs/run1/ads/ad1/style-v2-quote_thought.jpg?s=900" }] });
    expect(h.jobs).toHaveLength(1); // nothing new queued
    expect(h.rateKeys).toEqual([]);
  });
  it("makes new previews when the ad changed since the old ones (edit version moved)", async () => {
    h.jobs.push(job({ result: okResult(1) }));
    expect((await (await POST(req("POST"), ctx())).json()).state).toBe("pending");
    expect(h.jobs).toHaveLength(2);
  });
  it("does not retry at once after a failure, and tries again once the failure is old", async () => {
    h.jobs.push(job({ status: "succeeded", result: { ok: false, previewId: "p", code: "render_failed", message: "m" } }));
    expect((await (await POST(req("POST"), ctx())).json()).state).toBe("failed");
    expect(h.jobs).toHaveLength(1);
    h.jobs[0]!.createdAt = new Date(Date.now() - 11 * 60 * 1000);
    expect((await (await POST(req("POST"), ctx())).json()).state).toBe("pending");
    expect(h.jobs).toHaveLength(2);
  });
  it("answers 429 and queues nothing past the hourly cap", async () => {
    h.rateOk = false;
    const res = await POST(req("POST"), ctx());
    expect(res.status).toBe(429);
    expect(h.jobs).toHaveLength(0);
    expect(STYLE_PREVIEW_RATE.limit).toBeGreaterThan(0);
  });
  it("refuses people who can't edit (402), flat ads (409), visitors (401) and other workspaces' ads (404), queuing nothing", async () => {
    h.access = { allowed: false, reason: "none" };
    expect((await POST(req("POST"), ctx())).status).toBe(402);
    h.access = { allowed: true, reason: "subscription" };
    h.ads.ad1 = adRow({ visualBrief: { render: { path: "image" }, spec: SPEC } });
    expect((await POST(req("POST"), ctx())).status).toBe(409);
    h.ads.ad1 = adRow();
    h.user = null;
    expect((await POST(req("POST"), ctx())).status).toBe(401);
    h.user = { id: "u1" };
    expect((await POST(req("POST"), ctx("foreign"))).status).toBe(404);
    expect((await POST(req("POST"), ctx("nope"))).status).toBe(404);
    expect(h.jobs).toHaveLength(0);
  });
});

describe("GET style-previews", () => {
  it("only reports: none when nothing was asked, never queues", async () => {
    const res = await GET(req("GET"), ctx());
    expect(await res.json()).toEqual({ state: "none", tiles: [] });
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(h.jobs).toHaveLength(0);
  });
  it("reports pending while the job runs and ready after", async () => {
    h.jobs.push(job({ status: "running" }));
    expect((await (await GET(req("GET"), ctx())).json()).state).toBe("pending");
    h.jobs[0]!.status = "succeeded";
    h.jobs[0]!.result = okResult(2);
    expect((await (await GET(req("GET"), ctx())).json()).state).toBe("ready");
  });
  it("is closed to people who can't edit", async () => {
    h.access = { allowed: false, reason: "none" };
    expect((await GET(req("GET"), ctx())).status).toBe(402);
  });
});
