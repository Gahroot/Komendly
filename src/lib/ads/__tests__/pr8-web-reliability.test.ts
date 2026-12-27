import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

describe("PR A web reliability, security ordering, streaming & query batching", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
  });

  it("video-status webhook rejects bad HMAC before calling JSON.parse on invalid JSON", async () => {
    process.env.VIDEO_WEBHOOK_SECRET = "test-secret";
    vi.doMock("@/lib/ops/webhook-failure", () => ({ recordWebhookFailure: vi.fn() }));
    const { POST } = await import("@/app/api/webhooks/video-status/route");
    const parseSpy = vi.spyOn(JSON, "parse");
    const req = new NextRequest("https://example.com/api/webhooks/video-status", {
      method: "POST",
      headers: { "x-webhook-signature": "sha256=deadbeef" },
      body: "{not valid json",
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
    expect(parseSpy).not.toHaveBeenCalled();
    parseSpy.mockRestore();
  });

  it("/api/download streams upstream body without calling blob() and cancels non-ok body", async () => {
    vi.doMock("@/lib/auth", () => ({ getCookieUser: vi.fn(async () => ({ id: "u1" })) }));
    vi.doMock("node:dns/promises", () => ({ lookup: vi.fn(async () => [{ address: "93.184.216.34" }]) }));
    const cancel = vi.fn(async () => undefined);
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array([1, 2, 3]));
        c.close();
      },
    });
    const blob = vi.fn(async () => {
      throw new Error("blob() must not be called");
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: stream,
        blob,
        headers: new Headers({ "Content-Type": "video/mp4", "Content-Length": "3" }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
        body: { cancel },
        headers: new Headers(),
      });
    vi.stubGlobal("fetch", fetchMock);
    const { GET } = await import("@/app/api/download/route");
    const okRes = await GET(new NextRequest("https://example.com/api/download?url=https://example.com/v.mp4&filename=v.mp4"));
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("Content-Length")).toBe("3");
    expect(blob).not.toHaveBeenCalled();
    expect(new Uint8Array(await okRes.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));

    const errRes = await GET(new NextRequest("https://example.com/api/download?url=https://example.com/missing.mp4"));
    expect(errRes.status).toBe(404);
    expect(cancel).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("/api/studio/media checks workspace ownership before reading StudioMessage attachments", async () => {
    const findMsg = vi.fn(async () => ({ attachments: [] }));
    vi.doMock("@/lib/prisma", () => ({
      prisma: {
        studioRender: { findUnique: vi.fn(async () => ({ key: "studio/other/v1.mp4", posterKey: "studio/other/p1.png", version: 1, ratio: "9:16", messageId: "m1" })) },
        studioMessage: { findUnique: findMsg },
      },
    }));
    vi.doMock("@/lib/ads/workspace", async (orig) => ({
      ...(await orig<typeof import("@/lib/ads/workspace")>()),
      requireUser: vi.fn(async () => ({ id: "u1" })),
    }));
    vi.doMock("@/lib/studio/server", () => ({ workspaceOwnsKey: vi.fn(async () => false) }));
    vi.doMock("@/lib/ads/storage", () => ({ presignGet: vi.fn() }));
    const { GET } = await import("@/app/api/studio/media/route");
    const res = await GET(new NextRequest("https://example.com/api/studio/media?render=r1&download=1"));
    expect(res.status).toBe(404);
    expect(findMsg).not.toHaveBeenCalled();
  });

  it("trackAdsEvent with deterministic id prevents Meta CAPI & founder alert on P2002 duplicate", async () => {
    const forward = vi.fn(async () => ({ fbp: "fb.1" }));
    const alert = vi.fn(async () => undefined);
    const update = vi.fn(async () => ({}));
    const create = vi
      .fn()
      .mockResolvedValueOnce({ id: "purchased:checkoutSessionId:cs_1" })
      .mockRejectedValueOnce(Object.assign(new Error("Unique"), { code: "P2002" }));
    vi.doMock("@/lib/prisma", () => ({ prisma: { adsEvent: { create, update } } }));
    vi.doMock("@/lib/ads/meta-forward", () => ({ forwardAdsEventToMeta: forward }));
    vi.doMock("@/lib/ads/founder-alert", () => ({ founderAlert: alert }));
    const { trackAdsEvent } = await import("@/lib/ads/events");
    await trackAdsEvent("purchased", { id: "purchased:checkoutSessionId:cs_1", workspaceId: "w1", props: { checkoutSessionId: "cs_1" } });
    await trackAdsEvent("purchased", { id: "purchased:checkoutSessionId:cs_1", workspaceId: "w1", props: { checkoutSessionId: "cs_1" } });
    expect(create).toHaveBeenCalledTimes(2);
    expect(forward).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("sweepExpiredBoosts excludes already-swept rows via NOT EXISTS SQL and orders by expiresAt ASC", async () => {
    const queryRaw = vi.fn(async () => [{ id: "g1" }]);
    const expireBoostCredits = vi.fn(async () => ({ applied: true, delta: -50 }));
    vi.doMock("@/lib/prisma", () => ({ prisma: { $queryRaw: queryRaw } }));
    vi.doMock("@/lib/ads/credits", () => ({ expireBoostCredits, grantBoostCredits: vi.fn() }));
    const { sweepExpiredBoosts } = await import("@/lib/ads/subsuccess/boost-server");
    const res = await sweepExpiredBoosts(new Date("2026-12-26T00:00:00Z"));
    expect(res).toEqual([{ ledgerId: "g1", expired: 50 }]);
    const sqlStrings = (queryRaw.mock.calls[0] as unknown[])[0] as string[];
    const sql = sqlStrings.join(" ");
    expect(sql).toContain("NOT EXISTS");
    expect(sql).toContain('ORDER BY c."expiresAt" ASC');
  });

  it("loadStudioThread fetches newest 3000 events reversed to ascending order", async () => {
    vi.doUnmock("@/lib/studio/server");
    const findEvents = vi.fn(async () => [
      { id: BigInt(12), sessionId: "s1", messageId: "m2", type: "step", data: {}, createdAt: new Date("2026-12-26T00:02:00Z") },
      { id: BigInt(11), sessionId: "s1", messageId: "m1", type: "step", data: {}, createdAt: new Date("2026-12-26T00:01:00Z") },
    ]);
    vi.doMock("@/lib/prisma", () => ({
      prisma: {
        studioMessage: { findMany: vi.fn(async () => []) },
        studioRender: { findMany: vi.fn(async () => []) },
        studioUpload: { findMany: vi.fn(async () => []) },
        studioEvent: {
          findMany: findEvents,
          findFirst: vi.fn(async () => ({ id: BigInt(12), createdAt: new Date("2026-12-26T00:02:00Z") })),
        },
        brandProfile: { findFirst: vi.fn(async () => null) },
        adRun: { findMany: vi.fn(async () => []) },
        adsEvent: { findFirst: vi.fn(async () => null) },
      },
    }));
    const { loadStudioThread } = await import("@/lib/studio/server");
    const out = await loadStudioThread(
      { id: "s1", title: "Test", status: "idle", freeVideo: false, lastActivityAt: new Date(), archivedAt: null, autopilotWeek: null } as never,
      { id: "w1", subscriptionStatus: "none", adsPlan: null, stripeSubscriptionId: null } as never,
    );
    expect(findEvents).toHaveBeenCalledWith(expect.objectContaining({ orderBy: { id: "desc" }, take: 3000 }));
    expect(out.events.map((e) => e.id)).toEqual(["11", "12"]);
  });

  it("/api/reels/queue uses batched DISTINCT ON queries and parallel presignGet", async () => {
    process.env.REELS_AGENT_TOKEN = "secret-tok";
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([{ props: { reelId: "reel_123456", key: "reels/reel_123456/silent.mp4", script: "hello" } }])
      .mockResolvedValueOnce([{ props: { reelId: "reel_123456", key: "reels/reel_123456/voiced.mp4" } }]);
    const findFirst = vi.fn();
    const presignGet = vi.fn(async (k: string) => `https://s3.example/${k}`);
    vi.doMock("@/lib/prisma", () => ({
      prisma: {
        $queryRaw: queryRaw,
        adsEvent: {
          findMany: vi.fn(async () => [
            { id: "q1", props: { reelId: "reel_123456", platform: "ig", status: "queued", attempts: 0, nextAttemptAt: "2026-01-01T00:00:00Z" } },
          ]),
          findFirst,
        },
      },
    }));
    vi.doMock("@/lib/ads/storage", () => ({ presignGet }));
    const { GET } = await import("@/app/api/reels/queue/route");
    const bad = await GET(new Request("https://example.com/api/reels/queue", { headers: { authorization: "Bearer wrong" } }));
    expect(bad.status).toBe(401);
    const res = await GET(new Request("https://example.com/api/reels/queue", { headers: { authorization: "Bearer secret-tok" } }));
    expect(res.status).toBe(200);
    const json = (await res.json()) as { items: Array<{ voiced: boolean; videoUrl: string; script: string }> };
    expect(findFirst).not.toHaveBeenCalled();
    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect(json.items[0]).toMatchObject({ voiced: true, videoUrl: "https://s3.example/reels/reel_123456/voiced.mp4", script: "hello" });
  });
});
