// Growth Autopilot paused fallback (simulated via ADS_AUTOPILOT_ON_SALE_TEST=0): the checkout route refuses the
// autopilot plan, its $97 first month and its BFCM annual price with a clear message, and never calls Stripe.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.hoisted(() => { process.env.ADS_AUTOPILOT_ON_SALE_TEST = "0"; });

const db = vi.hoisted(() => ({
  adRun: { findFirst: vi.fn() },
  adsEvent: { findFirst: vi.fn() },
  adsWorkspace: { count: vi.fn(), update: vi.fn() },
  creditLedger: { findFirst: vi.fn() },
}));
const stripe = vi.hoisted(() => ({ checkout: { sessions: { create: vi.fn() } }, customers: { create: vi.fn() } }));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/ads/billing-stripe", () => ({ getAdsStripe: () => stripe, appUrl: () => "https://www.komendly.com" }));
vi.mock("@/lib/ads/workspace", () => ({
  requireUser: async () => ({ id: "u1", email: "a@b.co" }),
  getOrCreateWorkspace: async () => ({ id: "w1", name: "W", stripeCustomerId: "cus_1", stripeSubscriptionId: null, subscriptionStatus: "none", suspendedAt: null }),
  adsErrorResponse: (e: unknown) => new Response(String((e as Error)?.stack), { status: 500 }),
}));
vi.mock("@/lib/ads/events", () => ({ trackAdsEvent: vi.fn() }));
vi.mock("@/lib/offer-intel/server", () => ({ recordOfferConversions: vi.fn(), VISITOR_COOKIE: "v" }));
vi.mock("@/lib/ads/trade-server", () => ({ workspaceTrade: async () => null }));
vi.mock("@/lib/ads/referrals", () => ({ referralSummary: async () => ({ freeMonth: "none" }) }));

import { POST } from "@/app/api/ads-billing/checkout/route";
import { AUTOPILOT_ON_SALE } from "@/lib/ads/billing-config";

const post = (body: unknown) => POST(new NextRequest("http://x/api/ads-billing/checkout", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  process.env.STRIPE_ADS_AUTOPILOT_PRICE_ID = "price_auto";
  process.env.STRIPE_ADS_AUTOPILOT_LAUNCH_COUPON_ID = "coupon_auto";
  process.env.STRIPE_ADS_AD_DEPARTMENT_PRICE_ID = "price_dept";
  db.adRun.findFirst.mockResolvedValue({ completedAt: new Date(), id: "run_1" });
  db.adsEvent.findFirst.mockResolvedValue(null);
  db.adsWorkspace.count.mockResolvedValue(0);
  db.creditLedger.findFirst.mockResolvedValue(null);
  stripe.checkout.sessions.create.mockResolvedValue({ id: "cs_1", url: "https://checkout.stripe.test/x" });
});

describe("checkout while Growth Autopilot is paused", () => {
  it("the switch is off", () => expect(AUTOPILOT_ON_SALE).toBe(false));

  it.each([
    ["plan autopilot", { kind: "plan", key: "autopilot" }],
    ["plan autopilot (legacy body)", { plan: "autopilot" }],
    ["offer autopilot_launch", { kind: "offer", key: "autopilot_launch" }],
    ["BFCM annual autopilot", { kind: "plan", key: "autopilot", interval: "year", promo: "bfcm" }],
  ])("refuses %s with a clear message", async (_label, body) => {
    const res = await post(body);
    expect(res.status).toBe(410);
    const json = await res.json();
    expect(json.code).toBe("plan_unavailable");
    expect(json.error).toMatch(/isn't available right now.*Ozzy Ad Department/);
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("still sells Ozzy Ad Department", async () => {
    const res = await post({ kind: "plan", key: "ad_department" });
    if (res.status !== 200) throw new Error(await res.text());
    expect(stripe.checkout.sessions.create.mock.calls[0][0].line_items[0].price).toBe("price_dept");
  });
});
