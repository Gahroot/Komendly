import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

describe("PR D2 web batching, DISTINCT ON, concurrency, and body cleanup", () => {
  it("giftViews loads all runId and extraRunId records in a single adRun.findMany query", async () => {
    vi.resetModules();
    const findMany = vi.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
      where.id.in.map((id) => ({
        id,
        status: "completed",
        extraction: { brandName: `Brand ${id}` },
        staticCount: 1,
        ads: [{ id: `ad-${id}`, headline: `H ${id}`, assets: [{ id: `a-${id}`, ratio: "1:1", width: 1080, height: 1080 }] }],
      })),
    );
    vi.doMock("@/lib/prisma", () => ({ prisma: { adRun: { findMany } } }));
    const { giftViews } = await import("@/lib/ads/gifts");
    const mk = (i: number) => ({
      id: `g${i}`,
      token: `tok${i}`,
      status: "ready",
      senderName: "Alex",
      recipientName: null,
      recipientUrl: `https://b${i}.example`,
      note: null,
      viewCount: 0,
      viewedAt: null,
      claimedAt: null,
      createdAt: new Date("2026-12-01T00:00:00Z"),
      source: "outbound",
      runId: `r${i}`,
      extraRunId: `e${i}`,
      senderUserId: "u1",
      senderWorkspaceId: "w1",
      email: null,
      recipientDomainHash: null,
      error: null,
      updatedAt: new Date("2026-12-01T00:00:00Z"),
    });
    const views = await giftViews([mk(1) as never, mk(2) as never, mk(3) as never]);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0]?.[0].where.id.in).toEqual(["r1", "e1", "r2", "e2", "r3", "e3"]);
    expect(views).toHaveLength(3);
    expect(views[0]?.ads).toHaveLength(2);
    expect(views[2]?.businessName).toBe("Brand r3");
  });

  it("running/db uses DISTINCT ON via $queryRaw instead of full scans capped at 5000/500", async () => {
    vi.resetModules();
    const queryRaw = vi.fn()
      .mockResolvedValueOnce([{ workspaceId: "ws1", props: { monthlyLimitCents: 50000, currency: "USD" } }])
      .mockResolvedValueOnce([{ metaObjectId: "camp1", kind: "capped", evidence: { month: "2026-12" } }]);
    vi.doMock("@/lib/prisma", () => ({ prisma: { $queryRaw: queryRaw } }));
    const { workspacesWithLimit, loadLastActions } = await import("@/lib/ads/running/db");
    await workspacesWithLimit();
    const last = await loadLastActions("ws1", ["camp1"]);
    expect(queryRaw).toHaveBeenCalledTimes(2);
    expect(last.get("camp1")).toEqual({ kind: "capped", month: "2026-12" });
  });

  it("internal-call cancels unread non-JSON response bodies", async () => {
    const cancel = vi.fn(async () => {});
    const { callRoute } = await import("@/lib/agent-keys/internal-call");
    const res = await callRoute(
      async () =>
        ({
          status: 200,
          headers: new Headers({ "content-type": "text/plain" }),
          body: { cancel },
        }) as unknown as Response,
      { origin: "https://www.komendly.com", incoming: new Headers(), method: "GET", path: "/api/test" },
    );
    expect(res.status).toBe(200);
    expect(res.json).toEqual({});
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("meta-limits cron enforces bounded concurrency of 5 across workspaces", async () => {
    vi.resetModules();
    process.env.CRON_SECRET = "secret123";
    let inFlight = 0;
    let peak = 0;
    const ids = Array.from({ length: 12 }, (_, i) => `ws_${i}`);
    vi.doMock("@/lib/ads/running/db", () => ({
      defaultEnforceDeps: {},
      workspacesWithLimit: async () => ids,
    }));
    vi.doMock("@/lib/ads/running/enforce", () => ({
      enforceWorkspaceLimit: async (workspaceId: string) => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 15));
        inFlight--;
        return { workspaceId, paused: [], resumed: [], failed: [] };
      },
    }));
    const { GET } = await import("@/app/api/cron/meta-limits/route");
    const res = await GET(new NextRequest("https://www.komendly.com/api/cron/meta-limits", {
      headers: { authorization: "Bearer secret123" },
    }));
    expect(res.status).toBe(200);
    expect(peak).toBe(5);
  });

  it("owner-growth cron runs stripe, quickbooks, and metaLeads syncs concurrently", async () => {
    vi.resetModules();
    process.env.CRON_SECRET = "secret123";
    const order: string[] = [];
    let running = 0;
    let peak = 0;
    const runSync = (name: string) => async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 15));
      order.push(name);
      running--;
      return { ok: true };
    };
    vi.doMock("@/lib/owner-growth/results-server", () => ({
      syncDueStripe: runSync("stripe"),
      mirrorRecentMetaLeads: runSync("metaLeads"),
      sendDueDigests: async () => {
        order.push("digest");
        return { sent: 0 };
      },
    }));
    vi.doMock("@/lib/owner-growth/providers-server", () => ({ syncDueQuickBooks: runSync("quickbooks") }));
    vi.doMock("@/lib/owner-growth/report-server", () => ({ sendPendingRenewalReports: async () => { order.push("report"); return { sent: 0 }; } }));
    const { GET } = await import("@/app/api/cron/owner-growth/route");
    const res = await GET(new NextRequest("https://www.komendly.com/api/cron/owner-growth", {
      headers: { authorization: "Bearer secret123" },
    }));
    expect(res.status).toBe(200);
    expect(peak).toBe(3);
    expect(order.indexOf("digest")).toBeGreaterThan(2);
    expect(order.indexOf("report")).toBeGreaterThan(2);
  });
});
