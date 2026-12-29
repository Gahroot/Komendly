// The $97 question: does the "Start Ozzy Ad Department" button on the pricing page really open the $97 first-month checkout
// for someone who can have it, and does the page stop promising $97 to everyone else? Real plan-checkout / launch-offer /
// billing-config code and the real checkout route, with mocked Stripe and DB (nothing is charged).
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  adRun: { findMany: vi.fn(), findFirst: vi.fn() },
  adsEvent: { findFirst: vi.fn() },
  adsWorkspace: { update: vi.fn() },
  adsWorkspaceMember: { findFirst: vi.fn() },
  creditLedger: { findFirst: vi.fn() },
  adsFeatureFlag: { findUnique: vi.fn() },
}));
const stripe = vi.hoisted(() => ({ checkout: { sessions: { create: vi.fn() } }, customers: { create: vi.fn() } }));
const ws = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/ads/billing-stripe", () => ({ getAdsStripe: () => stripe, appUrl: () => "https://www.komendly.com", isBillingConfigured: () => Boolean(process.env.STRIPE_SECRET_KEY) }));
vi.mock("@/lib/ads/workspace", () => ({
  requireUser: async () => ({ id: "u1", email: "a@b.co" }),
  getHomeWorkspace: async () => ws.current,
  adsErrorResponse: (e: unknown) => new Response(String((e as Error)?.stack), { status: 500 }),
}));
vi.mock("@/lib/ads/events", () => ({ trackAdsEvent: vi.fn() }));
vi.mock("@/lib/offer-intel/server", () => ({ recordOfferConversions: vi.fn(), VISITOR_COOKIE: "v" }));
vi.mock("@/lib/ads/trade-server", () => ({ workspaceTrade: async () => null }));
vi.mock("@/lib/ads/referrals", () => ({ referralSummary: async () => ({ freeMonth: "none" }) }));

import { POST } from "@/app/api/ads-billing/checkout/route";
import { adsCheckout } from "../ads-checkout";
import { getLaunchOfferState } from "../launch-offer";
import { firstMonthForViewer } from "../first-month-viewer";
import { autoCheckoutRequest, billingLaunchOffers, firstMonthView, type AutoCheckoutRequest } from "../plan-checkout";
import { LAUNCH_QUARTER, offerCouponId, priceIdFor } from "../billing-config";

const NOW = new Date("2026-12-02T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const free = { id: "w1", name: "W", stripeCustomerId: "cus_1", stripeSubscriptionId: null, subscriptionStatus: "none", adsPlan: "trial", suspendedAt: null };
const sessionArgs = () => stripe.checkout.sessions.create.mock.calls[0]![0];
const post = (body: unknown) => POST(new NextRequest("http://x/api/ads-billing/checkout", { method: "POST", body: JSON.stringify(body) }));
/** A workspace whose free ads finished `h` hours ago (null = never ran the free pack). */
const finishedFreeAds = (h: number | null) => db.adRun.findMany.mockResolvedValue(h === null ? [] : [{ completedAt: hoursAgo(h), ads: [] }]);
/** What /ads/billing does with ?plan=ad_department: the viewer's open offers, then the one request AutoCheckout posts. */
async function pageRequest(yearly = false): Promise<AutoCheckoutRequest> {
  const department = await getLaunchOfferState("w1", NOW);
  const offers = billingLaunchOffers({ department, autopilot: { open: false, expiresAt: null }, autopilotSpotsLeft: 0, paid: false, suspended: false, configured: true, buyable: (o) => Boolean(priceIdFor(o) && offerCouponId(o)), autopilotOnSale: false });
  return autoCheckoutRequest({ planKey: "ad_department", yearly, offers });
}

afterEach(() => vi.useRealTimers());
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] }); // the checkout route reads the clock itself
  vi.setSystemTime(NOW);
  process.env.STRIPE_SECRET_KEY = "sk_test_not_real";
  process.env.STRIPE_ADS_AD_DEPARTMENT_PRICE_ID = "price_dept";
  process.env.STRIPE_ADS_AD_DEPARTMENT_ANNUAL_PRICE_ID = "price_dept_year";
  process.env.STRIPE_ADS_LAUNCH_FIRST_MONTH_COUPON_ID = "coup_first";
  ws.current = { ...free };
  db.adsEvent.findFirst.mockResolvedValue(null);
  db.adsWorkspaceMember.findFirst.mockResolvedValue({ workspace: { ...free } });
  stripe.checkout.sessions.create.mockResolvedValue({ id: "cs_1", url: "https://checkout.stripe.test/x" });
});

describe("the bug: a plain plan checkout is always the full price", () => {
  it("{kind:'plan', ad_department} (what the button used to send) carries no coupon, even inside the window", async () => {
    finishedFreeAds(1);
    expect((await post({ kind: "plan", key: "ad_department", interval: "month" })).status).toBe(200);
    expect(sessionArgs().discounts).toBeUndefined();
    expect(JSON.stringify(sessionArgs())).not.toContain("$97 today");
  });
});

describe("eligible: free ads finished inside the 72h window", () => {
  it("the pricing button sends the offer, and Stripe gets the existing $100-off first-month coupon on the plan price", async () => {
    finishedFreeAds(1);
    const req = await pageRequest();
    expect(req).toEqual({ kind: "offer", key: "launch_department", placement: "billing_offer" });
    expect((await post(req)).status).toBe(200);
    const p = sessionArgs();
    expect(p.mode).toBe("subscription");
    expect(p.line_items).toEqual([{ price: "price_dept", quantity: 1 }]);
    expect(p.discounts).toEqual([{ coupon: "coup_first" }]);
    expect(p.metadata).toMatchObject({ product: "ads", workspaceId: "w1", kind: "offer", plan: "ad_department", offer: "launch_department" });
    expect(JSON.stringify(p)).toContain("$97 today, then $197/month");
    // Paid: the next 3 months are offered first, then the page they were going to.
    expect(p.success_url).toBe("https://www.komendly.com/ads/next-3?next=%2Fads%2Fbilling%3Fcheckout%3Dsuccess&session_id={CHECKOUT_SESSION_ID}");
  });
  it("from the no-sign-in save page: same $97, back to that page, and no saved card is ever shown", async () => {
    finishedFreeAds(1);
    const req = new NextRequest("http://x/api/ads/save/checkout", { method: "POST" });
    const res = await adsCheckout(req, { id: "u1", email: "a@b.co" } as Parameters<typeof adsCheckout>[1], { kind: "offer", key: "launch_department", placement: "save_page" }, "tok.sig");
    expect(res.status).toBe(200);
    const p = sessionArgs();
    expect(p.discounts).toEqual([{ coupon: "coup_first" }]);
    expect(p.success_url).toBe("https://www.komendly.com/ads/save/tok.sig?checkout=success");
    expect(p.cancel_url).toBe("https://www.komendly.com/ads/save/tok.sig?checkout=canceled");
    expect(p.saved_payment_method_options).toBeUndefined();
  });
  it("the page says the $97 is open (with the time left)", async () => {
    finishedFreeAds(1);
    const v = await firstMonthForViewer({ id: "u1" }, NOW);
    expect(v).toEqual({ state: "open", expiresAt: new Date(NOW.getTime() + 71 * 3_600_000) });
  });
  it("yearly never gets the first-month offer: a normal yearly plan checkout", async () => {
    finishedFreeAds(1);
    expect(await pageRequest(true)).toEqual({ kind: "plan", key: "ad_department", interval: "year" });
  });
  it("a founder extension reopens the window", async () => {
    finishedFreeAds(100);
    db.adsEvent.findFirst.mockResolvedValue({ props: { until: new Date(NOW.getTime() + 3_600_000).toISOString() } });
    expect((await pageRequest()).kind).toBe("offer");
    expect((await firstMonthForViewer({ id: "u1" }, NOW)).state).toBe("open");
  });
});

describe("not eligible: the normal plan checkout, and the page promises no $97", () => {
  it("window closed (free ads finished 100h ago): plan request, server refuses a stale offer request, page says nothing about $97", async () => {
    finishedFreeAds(100);
    const req = await pageRequest();
    expect(req).toEqual({ kind: "plan", key: "ad_department", interval: "month" });
    const stale = await post({ kind: "offer", key: "launch_department" });
    expect(stale.status).toBe(410);
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    expect((await post(req)).status).toBe(200);
    expect(sessionArgs().discounts).toBeUndefined();
    expect(await firstMonthForViewer({ id: "u1" }, NOW)).toEqual({ state: "none" });
  });
  it("never finished free ads: plan request, page only explains how the first month works (not 'available')", async () => {
    finishedFreeAds(null);
    expect((await pageRequest()).kind).toBe("plan");
    expect(await firstMonthForViewer({ id: "u1" }, NOW)).toEqual({ state: "after_free_ads" });
  });
  it("signed out: not 'open'", async () => {
    expect(await firstMonthForViewer(null, NOW)).toEqual({ state: "after_free_ads" });
    expect(db.adsWorkspaceMember.findFirst).not.toHaveBeenCalled();
  });
  it("coupon or price not configured: never shown, never sold", async () => {
    finishedFreeAds(1);
    delete process.env.STRIPE_ADS_LAUNCH_FIRST_MONTH_COUPON_ID;
    expect(await pageRequest()).toEqual({ kind: "plan", key: "ad_department", interval: "month" });
    expect(await firstMonthForViewer({ id: "u1" }, NOW)).toEqual({ state: "none" });
    expect(await firstMonthForViewer(null, NOW)).toEqual({ state: "none" });
  });
  it("already on a plan, or suspended: nothing about $97", async () => {
    finishedFreeAds(1);
    db.adsWorkspaceMember.findFirst.mockResolvedValue({ workspace: { ...free, adsPlan: "ad_department", subscriptionStatus: "active" } });
    expect(await firstMonthForViewer({ id: "u1" }, NOW)).toEqual({ state: "none" });
    db.adsWorkspaceMember.findFirst.mockResolvedValue({ workspace: { ...free, suspendedAt: hoursAgo(1) } });
    expect(await firstMonthForViewer({ id: "u1" }, NOW)).toEqual({ state: "none" });
  });
  it("pure rule: only an open window is 'open'", () => {
    const base = { signedIn: true, paid: false, suspended: false, buyable: true };
    expect(firstMonthView({ ...base, window: { open: true, expiresAt: NOW } }).state).toBe("open");
    expect(firstMonthView({ ...base, window: { open: false, expiresAt: NOW } }).state).toBe("none");
    expect(firstMonthView({ ...base, window: { open: false, expiresAt: null } }).state).toBe("after_free_ads");
    expect(firstMonthView({ ...base, signedIn: false }).state).toBe("after_free_ads");
    expect(firstMonthView({ ...base, buyable: false }).state).toBe("none");
  });
  it("the offer is still the $97 first month, then $197", () => {
    expect(LAUNCH_QUARTER.firstPaymentCents).toBe(9700);
  });
});
