import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  adsFeatureFlag: { findUnique: vi.fn() },
  adsEvent: { create: vi.fn(), findMany: vi.fn(), count: vi.fn() },
  $queryRaw: vi.fn(),
}));
const mail = vi.hoisted(() => ({ sendAdsMail: vi.fn() }));
const sys = vi.hoisted(() => ({ systemEnabled: vi.fn(async () => true), recordSystemRun: vi.fn(async () => undefined) }));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/ads/mailer", () => ({ sendAdsMail: mail.sendAdsMail, appBaseUrl: () => "https://www.komendly.com" }));
vi.mock("@/lib/growth/systems", async () => {
  const actual = await vi.importActual<typeof import("@/lib/growth/systems")>("@/lib/growth/systems");
  return { ...actual, systemEnabled: sys.systemEnabled, recordSystemRun: sys.recordSystemRun };
});
vi.mock("@/lib/growth/adlib-report-server", () => ({
  loadAdlibReport: async () => ({
    collectedOn: "2026-12-20",
    advertisers: 100,
    indexable: true,
    liveAds: { multiAdShare: 0.4 },
    runDays: { median: 20, over90Share: 0.1 },
    byTrade: [],
  }),
}));
vi.mock("node:dns/promises", () => ({ lookup: vi.fn(async () => [{ address: "93.184.216.34" }]) }));

import { runNewsletter } from "@/lib/growth/newsletter-server";
import { buildWinbackRows } from "@/lib/growth/winback";
import { fetchPublicHtml } from "@/lib/growth/review-video-tool-server";

beforeEach(() => {
  vi.resetAllMocks();
  process.env.LIFECYCLE_EMAIL_SECRET = "secret";
  sys.systemEnabled.mockResolvedValue(true);
  sys.recordSystemRun.mockResolvedValue(undefined);
});

describe("PR9 web performance & reliability", () => {
  it("runNewsletter uses SQL query (no 50k cap) and claims sends atomically with P2002 skip", async () => {
    db.$queryRaw.mockResolvedValue([
      { subId: "sub1", email: "a@shop.co", userId: null },
      { subId: "sub2", email: "b@shop.co", userId: "u2" },
    ]);
    db.adsEvent.create
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce({ code: "P2002" });
    mail.sendAdsMail.mockResolvedValue({});
    const res = await runNewsletter(new Date("2026-12-24T14:00:00Z"));
    expect(res).toEqual({ status: "sent", sent: 1 });
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    expect(db.adsEvent.findMany).not.toHaveBeenCalled();
    expect(db.adsEvent.create.mock.calls[0]![0].data.id).toMatch(/^newsletter:sub1:/);
    expect(mail.sendAdsMail).toHaveBeenCalledTimes(1);
  });

  it("buildWinbackRows dedupes events matching both userId and workspaceId", () => {
    const t0 = new Date("2026-10-01T10:00:00Z");
    const rows = buildWinbackRows({
      cases: [{ key: "k1", kind: "churn", billing: "ads", userId: "u1", workspaceId: "w1", at: t0, invoiceId: "i1", plan: "starter", resolved: false }],
      users: [{ id: "u1", email: "a@shop.co", name: "Sam", subscriptionStatus: null }],
      workspaces: [{ id: "w1", subscriptionStatus: "canceled" }],
      events: [
        { name: "email_unsubscribed", userId: "u1", workspaceId: "w1", props: {}, createdAt: new Date(t0.getTime() + 1000) },
        { name: "purchased", userId: "u1", workspaceId: "w1", props: {}, createdAt: new Date(t0.getTime() + 2000) },
      ],
      packs: [],
    });
    expect(rows[0]!.state.unsubscribed).toBe(true);
    expect(rows[0]!.state.resolved).toBe(true);
  });

  it("fetchPublicHtml cancels unread response bodies on redirect and error status", async () => {
    const cancel1 = vi.fn(async () => undefined);
    const cancel2 = vi.fn(async () => undefined);
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ status: 302, headers: new Headers({ location: "https://example.com/final" }), body: { cancel: cancel1 } })
      .mockResolvedValueOnce({ status: 404, headers: new Headers({ "content-type": "text/html" }), body: { cancel: cancel2 } }));
    const out = await fetchPublicHtml("https://example.com/");
    expect(out).toBeNull();
    expect(cancel1).toHaveBeenCalledTimes(1);
    expect(cancel2).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});
