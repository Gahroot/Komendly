// /ads/billing render: current plan first and compact, ONE recommended plan with the only gold button, a real
// "Manage subscription" only when a subscription exists, "Payment received" + next step, and a canceled return that is one
// plain line + the same price card (no downsell wall). Real page and plan-checkout code; mocked auth, DB and Stripe.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  creditLedger: { findMany: vi.fn(async () => []), findFirst: vi.fn(async () => null) },
  adRun: { findMany: vi.fn(async (): Promise<unknown[]> => []), findFirst: vi.fn(async () => null) },
  adsEvent: { findFirst: vi.fn(async () => null) },
  ad: { findFirst: vi.fn(async () => null) },
}));
const state = vi.hoisted(() => ({ ws: {} as Record<string, unknown>, sync: "skipped" as string }));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => ({ id: "u1", email: "a@b.co" }) }));
vi.mock("@/lib/ads/workspace", () => ({ getOrCreateWorkspace: async () => state.ws }));
vi.mock("@/lib/ads/billing-sync", () => ({ syncAdsCheckout: async () => state.sync }));
vi.mock("@/lib/ads/referrals", () => ({ expiringCredits: async () => [], ensureReferralCode: async () => "REF1" }));
vi.mock("@/lib/ads/subsuccess/boost-server", () => ({ activeBoosts: async () => [] }));
vi.mock("@/lib/ads/self-refund", () => ({ getSelfRefundEligibility: async () => ({ ok: false, reason: "no_payment" }) }));
vi.mock("@/lib/ads/founding-spots", () => ({ foundingSpotsLeft: async () => 0 }));
vi.mock("@/lib/ads/checkout-pixel", () => ({ loadCheckoutPixel: async () => null }));
vi.mock("@/lib/ads/events", () => ({ trackAdsEvent: vi.fn() }));
vi.mock("@/lib/ads/billing-stripe", () => ({ isBillingConfigured: () => true, getAdsStripe: () => null, appUrl: () => "https://x.test" }));
vi.mock("@/components/ads/ads-nav", () => ({ AdsNav: () => null }));
vi.mock("@/components/ads/launch-guide-card", () => ({ LaunchGuideCard: () => null }));
vi.mock("@/components/ads/unlock-pack-offer", () => ({ UnlockPackNext: () => null }));
vi.mock("@/components/analytics/pricing-beacon", () => ({ PricingBeacon: () => null }));
vi.mock("@/components/analytics/checkout-return-tracker", () => ({ CheckoutReturnTracker: () => null }));
vi.mock("../_components/free-ads-card", () => ({ FreeAdsCard: () => null }));
vi.mock("../_components/self-refund-button", () => ({ SelfRefundButton: () => null }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); }, useRouter: () => ({}) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

import AdsBillingPage from "../page";

const NOW = new Date("2026-12-02T12:00:00Z");
const baseWs = { id: "w1", name: "W", adsPlan: "trial", subscriptionStatus: "none", stripeCustomerId: null, stripeSubscriptionId: null, creditBalance: 10, currentPeriodEnd: null, trialUsedAt: null, suspendedAt: null, studioOfferReadyAt: null, unlimitedUntil: null };
const paidWs = { ...baseWs, adsPlan: "ad_department", subscriptionStatus: "active", stripeCustomerId: "cus_1", stripeSubscriptionId: "sub_1", creditBalance: 900, currentPeriodEnd: new Date("2026-12-20T00:00:00Z") };
async function render(sp: Record<string, string> = {}): Promise<string> {
  return renderToStaticMarkup(await AdsBillingPage({ searchParams: Promise.resolve(sp) }));
}
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
/** The gold (default-variant) buttons: the shadcn default button carries bg-primary; outline ones don't. */
const goldButtons = (h: string) => (h.match(/<button[^>]*class="[^"]*\bbg-primary\b[^"]*"/g) ?? []).length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  process.env.STRIPE_SECRET_KEY = "sk_test_not_real";
  process.env.STRIPE_ADS_AD_DEPARTMENT_PRICE_ID = "price_dept";
  process.env.STRIPE_ADS_AD_DEPARTMENT_ANNUAL_PRICE_ID = "price_dept_y";
  process.env.STRIPE_ADS_STARTER_PRICE_ID = "price_starter";
  process.env.STRIPE_ADS_STARTER_ANNUAL_PRICE_ID = "price_starter_y";
  process.env.STRIPE_ADS_AGENCY_PRICE_ID = "price_agency";
  process.env.STRIPE_ADS_LAUNCH_FIRST_MONTH_COUPON_ID = "coup_first";
  process.env.STRIPE_ADS_TOPUP_10_PRICE_ID = "price_t10";
  process.env.STRIPE_ADS_TOPUP_30_PRICE_ID = "price_t30";
  state.ws = { ...baseWs };
  state.sync = "skipped";
  db.adRun.findMany.mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());

describe("/ads/billing hierarchy for a free workspace", () => {
  it("current plan first and compact, then ONE recommended plan with the only gold button", async () => {
    const h = await render();
    const t = text(h);
    expect(h.indexOf('data-section="current-plan"')).toBeGreaterThan(-1);
    expect(h.indexOf('data-section="current-plan"')).toBeLessThan(h.indexOf("data-recommended-plan"));
    expect(h.match(/data-recommended-plan=/g)).toHaveLength(1);
    expect(goldButtons(h)).toBe(1);
    expect(t).toContain("$197 / month");
    expect(t).toContain("Start Ozzy Ad Department");
    expect(t).not.toContain("$97");
  });
  it("no greyed dead 'Manage subscription' button when there is no subscription", async () => {
    expect(text(await render())).not.toContain("Manage subscription");
  });
  it("no empty fourth column, no repeated plan cards: Ozzy Ad Department is offered once", async () => {
    const h = await render();
    expect(h).not.toContain("xl:grid-cols-4");
    expect(h.match(/Start Ozzy Ad Department/g)).toHaveLength(1);
    expect(text(h)).toContain("Other plans");
    expect(text(h)).toContain("Choose Starter");
  });
  it("plain words: no multiples, per-credit prices, stacked value, awareness levels or bonus-credit talk", async () => {
    const t = text(await render());
    for (const re of [/20x/i, /50x/i, /per credit/i, /stacked value/i, /1,119/, /awareness/i, /720/, /unlimited/i, /autopilot/i, /website2ads/i]) expect(t).not.toMatch(re);
    expect(t).toContain("One credit makes one ad.");
  });
  it("keeps the real guarantee and the no-promise line", async () => {
    const t = text(await render());
    expect(t).toContain("within 7 days of you connecting Meta, or your first month is refunded");
    expect(t).toContain("30-day full refund");
    expect(t).toContain("We can't promise a number of leads or sales.");
  });
  it("credit history is folded away, not a wall at the bottom", async () => {
    expect(await render()).toContain('data-section="credit-history"');
  });
});

describe("/ads/billing first month", () => {
  it("open window: the recommended card IS the $97 offer, still only one gold button", async () => {
    db.adRun.findMany.mockResolvedValue([{ completedAt: new Date(NOW.getTime() - 3_600_000), ads: [] }]);
    const h = await render();
    expect(h).toContain('data-first-month="open"');
    expect(text(h)).toContain("$97 your first month");
    expect(text(h)).toContain("Start for $97");
    expect(h.match(/data-recommended-plan=/g)).toHaveLength(1);
    expect(goldButtons(h)).toBe(1);
  });
  it("window closed: the real $197 only", async () => {
    db.adRun.findMany.mockResolvedValue([{ completedAt: new Date(NOW.getTime() - 100 * 3_600_000), ads: [] }]);
    const h = await render();
    expect(h).toContain('data-first-month="none"');
    expect(text(h)).not.toContain("$97");
  });
  it("yearly view: the recommended card shows the yearly price and never the first-month offer", async () => {
    db.adRun.findMany.mockResolvedValue([{ completedAt: new Date(NOW.getTime() - 3_600_000), ads: [] }]);
    const h = await render({ billing: "year" });
    expect(text(h)).toContain("$1,970");
    expect(text(h)).not.toContain("$97 your first month");
  });
});

describe("/ads/billing for a paying customer", () => {
  beforeEach(() => { state.ws = { ...paidWs }; });
  it("current plan first, a real obvious Manage subscription button, no plan grid, no recommended plan card", async () => {
    const h = await render();
    const t = text(h);
    expect(t).toContain("Ozzy Ad Department");
    expect(t).toContain("Renews 2026-12-20");
    expect(t).toContain("Manage subscription");
    expect(h).not.toContain("data-recommended-plan");
    expect(t).not.toContain("Other plans");
    expect(t).not.toContain("Choose a plan");
    expect(goldButtons(h)).toBe(1);
    expect(h).not.toMatch(/<button[^>]*\sdisabled=""[^>]*>[^<]*Manage subscription/);
    expect(h).toMatch(/<button[^>]*>[^<]*Manage subscription/);
  });
  it("what-you-get is plain words (no multiples)", async () => {
    const t = text(await render());
    expect(t).toContain("Ozzy Ad Coach tells you which ads to keep and which to drop");
    expect(t).not.toMatch(/20x|Starter usage/i);
  });
});

describe("/ads/billing return states", () => {
  it("plan bought: 'Payment received. You're in...' with a Make your next ads button", async () => {
    state.ws = { ...paidWs };
    state.sync = "fulfilled";
    const h = await render({ checkout: "success", session_id: "cs_test_123456789012345678901234" });
    expect(text(h)).toContain("Payment received. You're in. Ozzy is making this week's ads now.");
    expect(h).toContain('href="/ads/app"');
    expect(text(h)).toContain("Make your next ads");
  });
  it("credits bought: Payment received + the same next step", async () => {
    state.ws = { ...baseWs, creditBalance: 40 };
    state.sync = "fulfilled";
    const h = await render({ checkout: "success", session_id: "cs_test_123456789012345678901234", bought: "topup_30" });
    expect(text(h)).toContain("Payment received.");
    expect(text(h)).toContain("Make your next ads");
  });
  it("still processing: no 'Payment received' claim", async () => {
    state.ws = { ...baseWs };
    state.sync = "unpaid";
    expect(text(await render({ checkout: "success", session_id: "cs_test_123456789012345678901234" }))).not.toContain("Payment received");
  });
  it("canceled: one plain line and the same price card, no downsell wall", async () => {
    const h = await render({ checkout: "canceled", declined: "ad_department" });
    const t = text(h);
    expect(t).toContain("Checkout canceled. Nothing was charged.");
    expect(h.match(/data-recommended-plan=/g)).toHaveLength(1);
    expect(t).not.toContain("Start smaller");
    expect(t).not.toContain("Just buy the ads");
    expect(t).not.toContain("Unlock this pack");
    expect(goldButtons(h)).toBe(1);
  });
});
