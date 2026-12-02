// RF-019/RF-020: the $97 launch checkouts state "$97 today, then $X/month" in Stripe, and the recovery-email resume
// route shares the main route's return URLs and saved-card options. Mocked Stripe + DB: no real Stripe call.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
// Growth Autopilot is paused (AUTOPILOT_ON_SALE false); these tests cover the on-sale code paths for when it returns.
vi.hoisted(() => { process.env.ADS_AUTOPILOT_ON_SALE_TEST = "1"; });

const db = vi.hoisted(() => ({
  adRun: { findFirst: vi.fn() },
  adsEvent: { findFirst: vi.fn(), create: vi.fn() },
  adsWorkspace: { count: vi.fn(), update: vi.fn(), findFirst: vi.fn() },
  creditLedger: { findFirst: vi.fn() },
  user: { findUnique: vi.fn() },
}));
const stripe = vi.hoisted(() => ({ checkout: { sessions: { create: vi.fn() } }, customers: { create: vi.fn() } }));
const ws = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const token = vi.hoisted(() => ({ current: null as unknown }));
const offers = vi.hoisted(() => ({ department: true, autopilot: true }));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/ads/billing-stripe", () => ({ getAdsStripe: () => stripe, appUrl: () => "https://www.komendly.com" }));
vi.mock("@/lib/ads/workspace", () => ({
  requireUser: async () => ({ id: "u1", email: "a@b.co" }),
  getOrCreateWorkspace: async () => ws.current,
  adsErrorResponse: (e: unknown) => new Response(String((e as Error)?.stack), { status: 500 }),
}));
vi.mock("@/lib/ads/events", () => ({ trackAdsEvent: vi.fn() }));
vi.mock("@/lib/offer-intel/server", () => ({ recordOfferConversions: vi.fn(), VISITOR_COOKIE: "v" }));
vi.mock("@/lib/ads/trade-server", () => ({ workspaceTrade: async () => null }));
vi.mock("@/lib/ads/referrals", () => ({ referralSummary: async () => ({ freeMonth: "none" }) }));
vi.mock("@/lib/ads/launch-offer", () => ({ getLaunchOfferState: async () => ({ open: offers.department, expiresAt: new Date(Date.now() + 3_600_000) }), getOfferExtensionUntil: async () => null }));
vi.mock("@/lib/ads/autopilot-launch", () => ({ getAutopilotLaunchState: async () => ({ open: offers.autopilot, expiresAt: null, used: false }) }));
vi.mock("@/lib/stripe", () => ({ stripe: {} }));
vi.mock("@/lib/first-video-server", () => ({ findOfferUser: vi.fn(), startFirstVideoCheckout: vi.fn() }));
vi.mock("@/lib/growth/checkout-recovery-server", () => ({ ensureRecoveryCoupon: async () => "recovery_20" }));
vi.mock("@/lib/growth/checkout-recovery", async (orig) => ({
  ...(await orig<typeof import("@/lib/growth/checkout-recovery")>()),
  verifyResumeToken: () => token.current,
  discountActive: () => false,
}));

import { POST } from "@/app/api/ads-billing/checkout/route";
import { GET } from "@/app/api/recovery/resume/route";

const DEPT = { kind: "offer", key: "launch_department" };

beforeEach(() => {
  vi.clearAllMocks();
  offers.department = true;
  offers.autopilot = true;
  process.env.STRIPE_ADS_AUTOPILOT_PRICE_ID = "price_auto";
  process.env.STRIPE_ADS_AUTOPILOT_LAUNCH_COUPON_ID = "coupon_200";
  db.adsWorkspace.count.mockResolvedValue(0);
  process.env.STRIPE_ADS_AD_DEPARTMENT_PRICE_ID = "price_dept";
  process.env.STRIPE_ADS_LAUNCH_FIRST_MONTH_COUPON_ID = "coupon_100";
  process.env.STRIPE_ADS_UNLOCK_PACK_PRICE_ID = "price_unlock";
  ws.current = { id: "w1", name: "W", ownerId: "u1", stripeCustomerId: "cus_1", stripeSubscriptionId: null, subscriptionStatus: "none", suspendedAt: null };
  db.adsWorkspace.findFirst.mockResolvedValue(ws.current);
  db.user.findUnique.mockResolvedValue({ email: "a@b.co" });
  db.adsEvent.create.mockResolvedValue({});
  db.adsEvent.findFirst.mockResolvedValue(null);
  db.adRun.findFirst.mockResolvedValue({ id: "run_9" });
  stripe.checkout.sessions.create.mockResolvedValue({ id: "cs_1", url: "https://checkout.stripe.test/x" });
});

describe("main checkout: $97 Ad Department first month", () => {
  it("says $97 today, then $197/month, and cancel returns with declined", async () => {
    const res = await POST(new NextRequest("http://x/api/ads-billing/checkout", { method: "POST", body: JSON.stringify({ ...DEPT, placement: "billing_resume" }) }));
    if (res.status !== 200) throw new Error(await res.text());
    const p = stripe.checkout.sessions.create.mock.calls[0][0];
    expect(p.discounts).toEqual([{ coupon: "coupon_100" }]);
    expect(p.custom_text.submit.message).toMatch(/^\$97 today, then \$197\/month/);
    expect(p.cancel_url).toBe("https://www.komendly.com/ads/billing?checkout=canceled&declined=launch_department");
    expect(p.saved_payment_method_options).toBeDefined();
  });
});

describe("main checkout: $9 unlock and subscriptions", () => {
  it("$9 unlock: cancel goes back to the pack, a receipt invoice is made, ads metadata kept", async () => {
    const res = await POST(new NextRequest("http://x/api/ads-billing/checkout", { method: "POST", body: JSON.stringify({ kind: "topup", key: "unlock_pack", returnRunId: "run_9" }) }));
    if (res.status !== 200) throw new Error(await res.text());
    const p = stripe.checkout.sessions.create.mock.calls[0][0];
    expect(p.mode).toBe("payment");
    expect(p.cancel_url).toBe("https://www.komendly.com/ads/runs/run_9?checkout=canceled");
    expect(p.success_url).toContain("/ads/runs/run_9?checkout=success&bought=unlock_pack");
    expect(p.invoice_creation).toEqual({ enabled: true, invoice_data: { metadata: expect.objectContaining({ product: "ads" }) } });
  });
  it("subscriptions never get invoice_creation (Stripe makes their invoices itself)", async () => {
    await POST(new NextRequest("http://x/api/ads-billing/checkout", { method: "POST", body: JSON.stringify(DEPT) }));
    expect(stripe.checkout.sessions.create.mock.calls[0][0].invoice_creation).toBeUndefined();
  });
});

describe("recovery resume route", () => {
  const resume = () => GET(new NextRequest("https://www.komendly.com/api/recovery/resume?t=x"));
  it("offer resume: same return URLs, saved card, and terms line as the main route", async () => {
    token.current = { u: "u1", w: "w1", b: "ads", st: "s1", k: "ck1", i: DEPT };
    const res = await resume();
    expect(res.status).toBe(303);
    const p = stripe.checkout.sessions.create.mock.calls[0][0];
    expect(p.success_url).toBe("https://www.komendly.com/ads/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}");
    expect(p.cancel_url).toBe("https://www.komendly.com/ads/billing?checkout=canceled&declined=launch_department");
    expect(p.saved_payment_method_options.allow_redisplay_filters).toEqual(["always", "limited", "unspecified"]);
    expect(p.custom_text.submit.message).toMatch(/^\$97 today, then \$197\/month/);
  });
  it("$9 unlock resume: back to the pack, card saved for later", async () => {
    token.current = { u: "u1", w: "w1", b: "ads", st: "s1", k: "ck1", i: { kind: "topup", key: "unlock_pack" } };
    await resume();
    const p = stripe.checkout.sessions.create.mock.calls[0][0];
    expect(p.success_url).toContain("/ads/runs/run_9?checkout=success&bought=unlock_pack");
    expect(p.cancel_url).toBe("https://www.komendly.com/ads/runs/run_9?checkout=canceled");
    expect(p.payment_intent_data.setup_future_usage).toBe("off_session");
    expect(p.invoice_creation).toEqual({ enabled: true, invoice_data: { metadata: expect.objectContaining({ product: "ads", topup: "unlock_pack" }) } });
  });
});

describe("recovery resume: launch coupon only while the offer is open", () => {
  const resume = () => GET(new NextRequest("https://www.komendly.com/api/recovery/resume?t=x"));
  const call = () => stripe.checkout.sessions.create.mock.calls[0][0];

  it("launch_department open: $100-off coupon, offer metadata", async () => {
    token.current = { u: "u1", w: "w1", b: "ads", st: "s1", k: "ck1", i: DEPT };
    await resume();
    expect(call().discounts).toEqual([{ coupon: "coupon_100" }]);
    expect(call().metadata).toMatchObject({ kind: "offer", plan: "ad_department", offer: "launch_department" });
  });
  it("launch_department closed: normal $197 plan price, no coupon, says the $97 price ended", async () => {
    offers.department = false;
    token.current = { u: "u1", w: "w1", b: "ads", st: "s1", k: "ck1", i: DEPT };
    await resume();
    const p = call();
    expect(p.discounts).toBeUndefined();
    expect(p.line_items[0].price).toBe("price_dept");
    expect(p.metadata).toMatchObject({ kind: "plan", plan: "ad_department" });
    expect(p.metadata.offer).toBeUndefined();
    expect(p.custom_text.submit.message).toMatch(/^Your \$97 first-month price has ended\. You pay the normal price: \$197\/month/);
    expect(p.cancel_url).toContain("declined=ad_department");
  });
  it("autopilot_launch open: $297 price + first-month coupon, back to the team page", async () => {
    token.current = { u: "u1", w: "w1", b: "ads", st: "s1", k: "ck1", i: { kind: "offer", key: "autopilot_launch" } };
    await resume();
    const p = call();
    expect(p.line_items[0].price).toBe("price_auto");
    expect(p.discounts).toEqual([{ coupon: "coupon_200" }]);
    expect(p.custom_text.submit.message).toMatch(/^\$97 today, then \$297\/month/);
    expect(p.success_url).toContain("/ads/team?checkout=success");
  });
  it("autopilot_launch closed: normal $297 plan price, no coupon, says so", async () => {
    offers.autopilot = false;
    token.current = { u: "u1", w: "w1", b: "ads", st: "s1", k: "ck1", i: { kind: "offer", key: "autopilot_launch" } };
    await resume();
    const p = call();
    expect(p.discounts).toBeUndefined();
    expect(p.metadata).toMatchObject({ kind: "plan", plan: "autopilot" });
    expect(p.custom_text.submit.message).toMatch(/^Your \$97 first-month price has ended\. You pay the normal price: \$297\/month/);
  });
  it("autopilot with every founding spot taken: no checkout", async () => {
    db.adsWorkspace.count.mockResolvedValue(10);
    token.current = { u: "u1", w: "w1", b: "ads", st: "s1", k: "ck1", i: { kind: "offer", key: "autopilot_launch" } };
    const res = await resume();
    expect(res.status).toBe(303);
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    expect(res.headers.get("location")).toContain("/ads/billing");
  });
});
