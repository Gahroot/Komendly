// /ads/billing render: current plan first and compact, ONE recommended plan with the only gold button, a real
// "Manage subscription" only when a subscription exists, "Payment received" + next step, and a canceled return that is one
// plain line + the same price card (no downsell wall). Real page and plan-checkout code; mocked auth, DB and Stripe.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  creditLedger: { findMany: vi.fn(async (_a?: unknown): Promise<unknown[]> => []), findFirst: vi.fn(async () => null) },
  adRun: { findMany: vi.fn(async (): Promise<unknown[]> => []), findFirst: vi.fn(async (): Promise<unknown> => null) },
  adsEvent: { findFirst: vi.fn(async () => null), findMany: vi.fn(async (): Promise<unknown[]> => []) },
  ad: { findFirst: vi.fn(async () => null) },
  adsWorkspace: { findUnique: vi.fn(async () => ({ parentWorkspaceId: null })) },
}));
const state = vi.hoisted(() => ({ ws: {} as Record<string, unknown>, sync: "skipped" as string, stripe: null as unknown, spots: 0 }));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => ({ id: "u1", email: "a@b.co" }) }));
vi.mock("@/lib/ads/workspace", () => ({ getHomeWorkspace: async () => state.ws }));
vi.mock("@/lib/ads/billing-sync", () => ({ syncAdsCheckout: async () => state.sync }));
vi.mock("@/lib/ads/referrals", () => ({ expiringCredits: async () => [], ensureReferralCode: async () => "REF1" }));
vi.mock("@/lib/ads/subsuccess/boost-server", () => ({ activeBoosts: async () => [] }));
vi.mock("@/lib/ads/self-refund", () => ({ getSelfRefundEligibility: async () => ({ ok: false, reason: "no_payment" }) }));
vi.mock("@/lib/ads/founding-spots", () => ({ foundingSpotsLeft: async () => state.spots }));
vi.mock("@/lib/ads/checkout-pixel", () => ({ loadCheckoutPixel: async () => null }));
vi.mock("@/lib/ads/events", () => ({ trackAdsEvent: vi.fn() }));
vi.mock("@/lib/ads/billing-stripe", () => ({ isBillingConfigured: () => true, getAdsStripe: () => state.stripe, appUrl: () => "https://x.test" }));
vi.mock("@/components/ads/ads-nav", () => ({ AdsNav: () => null }));
vi.mock("@/components/ads/launch-guide-card", () => ({ LaunchGuideCard: () => null }));
vi.mock("@/components/ads/unlock-pack-offer", () => ({ UnlockPackNext: () => "UNLOCKED_CARD" }));
vi.mock("@/components/analytics/pricing-beacon", () => ({ PricingBeacon: () => null }));
vi.mock("@/components/analytics/checkout-return-tracker", () => ({ CheckoutReturnTracker: () => null }));
vi.mock("../_components/free-ads-card", () => ({ FreeAdsCard: () => null }));
vi.mock("../_components/self-refund-button", () => ({ SelfRefundButton: () => null }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); }, useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

import { ADS_GUARANTEE } from "@/lib/ads/billing-config";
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
  state.stripe = null;
  state.spots = 0;
  db.creditLedger.findMany.mockImplementation(async () => []);
  db.adsEvent.findMany.mockImplementation(async () => []);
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
    expect(t).toContain(ADS_GUARANTEE);
    expect(t).not.toContain("within 7 days of you connecting Meta");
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
    expect(t).toContain("Renews Dec 20");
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
    expect(t).toContain("Send Ozzy Ad Coach your results and he tells you which ads to keep and which to stop");
    expect(t).not.toMatch(/20x|Starter usage/i);
  });
  it("arriving with ?plan=autopilot while already subscribed explains switching via Manage subscription without auto-checkout", async () => {
    process.env.STRIPE_ADS_AUTOPILOT_PRICE_ID = "price_autopilot";
    try {
      const t = text(await render({ plan: "autopilot" }));
      expect(t).toContain("You already have a plan on this workspace. Use Manage subscription below to switch to Ozzy's AI Marketing Team.");
    } finally {
      delete process.env.STRIPE_ADS_AUTOPILOT_PRICE_ID;
    }
  });
});

describe("/ads/billing Growth Autopilot on yearly view", () => {
  it("keeps Growth Autopilot visible and monthly-only when ?billing=year and STRIPE_ADS_AUTOPILOT_PRICE_ID is configured", async () => {
    state.spots = 3;
    process.env.STRIPE_ADS_AUTOPILOT_PRICE_ID = "price_autopilot";
    try {
      const t = text(await render({ billing: "year" }));
      expect(t).toContain("Ozzy's AI Marketing Team");
      expect(t).toContain("$297 / month");
      expect(t).toContain("Monthly only.");
    } finally {
      delete process.env.STRIPE_ADS_AUTOPILOT_PRICE_ID;
    }
  });
  it("does not repeat Growth Autopilot at $297 when the $97 first-month offer is already open", async () => {
    state.spots = 3;
    process.env.STRIPE_ADS_AUTOPILOT_PRICE_ID = "price_autopilot";
    process.env.STRIPE_ADS_AUTOPILOT_LAUNCH_COUPON_ID = "coup_autopilot";
    db.adRun.findFirst.mockResolvedValue({ completedAt: new Date(NOW.getTime() - 3_600_000), id: "run_free" });
    try {
      const h = await render();
      const t = text(h);
      expect(t).toContain("$97 today, then $297/month");
      expect(t).not.toContain("Choose Growth Autopilot");
    } finally {
      delete process.env.STRIPE_ADS_AUTOPILOT_PRICE_ID;
      delete process.env.STRIPE_ADS_AUTOPILOT_LAUNCH_COUPON_ID;
      db.adRun.findFirst.mockResolvedValue(null);
    }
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

const unix = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);
const stripeWith = (sub: () => Promise<unknown>) => ({ subscriptions: { retrieve: vi.fn(sub) } });

describe("/ads/billing plan card: cancelled subscriptions", () => {
  beforeEach(() => { state.ws = { ...paidWs }; });
  it("cancel_at_period_end: 'Ends Dec 20. You keep your plan until then.' and a way to resume, never 'Renews'", async () => {
    state.stripe = stripeWith(async () => ({ cancel_at_period_end: true, cancel_at: unix("2026-12-20T00:00:00Z"), items: { data: [{ current_period_end: unix("2026-12-20T00:00:00Z") }] } }));
    const t = text(await render());
    expect(t).toContain("Ends Dec 20. You keep your plan until then.");
    expect(t).not.toContain("Renews");
    expect(t).toContain("Changed your mind? Tap Manage subscription to keep your plan.");
  });
  it("not cancelling: still 'Renews Dec 20'", async () => {
    state.stripe = stripeWith(async () => ({ cancel_at_period_end: false, cancel_at: null, items: { data: [{ current_period_end: unix("2026-12-20T00:00:00Z") }] } }));
    expect(text(await render())).toContain("Renews Dec 20");
  });
  it("Stripe unreachable: fails soft to today's text", async () => {
    state.stripe = stripeWith(async () => { throw new Error("network"); });
    const t = text(await render());
    expect(t).toContain("Renews Dec 20");
    expect(t).toContain("Manage subscription");
  });
  it("after it ended: 'Canceled on Dec 20.' (no plan card pretending to renew)", async () => {
    state.ws = { ...paidWs, subscriptionStatus: "canceled", canceledAt: new Date("2026-12-20T00:00:00Z") };
    const t = text(await render());
    expect(t).toContain("Canceled on Dec 20.");
    expect(t).not.toContain("Renews");
  });
});

describe("/ads/billing plan card: people who paid once do not look unpaid", () => {
  const ledgerFor = (rows: Record<string, unknown>[]) => db.creditLedger.findMany.mockImplementation(async (a?: unknown) => {
    const reason = (a as { where?: { reason?: unknown } } | undefined)?.where?.reason as { in?: string[] } | string | undefined;
    return typeof reason === "object" && reason?.in ? [] : rows;
  });
  it("$9 unlock: 'Pack unlocked', not 'Free plan'", async () => {
    ledgerFor([{ id: "l1", note: "unlock_pack", delta: 3, balanceAfter: 13, reason: "topup", stripeRef: "checkout:cs_1", createdAt: new Date("2026-12-01T00:00:00Z") }]);
    const t = text(await render());
    expect(t).toContain("Pack unlocked");
    expect(t).not.toContain("Free plan");
    expect(t).not.toContain("Pick a plan below to make more ads and videos.");
  });
  it("$19 editor pass: 'Editor pass until <date>' from the ledger", async () => {
    ledgerFor([{ id: "l2", note: "editor_pass", delta: 0, balanceAfter: 10, reason: "topup", stripeRef: "checkout:cs_2", createdAt: new Date("2026-12-01T00:00:00Z") }]);
    const t = text(await render());
    expect(t).toContain("Editor pass until Dec 31.");
    expect(t).not.toContain("Free plan");
  });
  it("nothing bought: still the free plan", async () => {
    expect(text(await render())).toContain("Free plan");
  });
});

describe("/ads/billing payments", () => {
  it("shows the dollar amount from the stored payment and a Receipt link, above the credit history", async () => {
    db.adsEvent.findMany.mockResolvedValue([{ name: "purchased", createdAt: new Date("2026-12-01T00:00:00Z"), props: { checkoutSessionId: "cs_live_abc123", kind: "topup", key: "unlock_pack", amountCents: 900, currency: "usd" } }]);
    const h = await render();
    const t = text(h);
    expect(t).toContain("Payments");
    expect(t).toContain("Unlock this pack");
    expect(t).toContain("$9");
    expect(h).toContain('href="/api/ads-billing/receipt?session=cs_live_abc123"');
    expect(h.indexOf('data-section="payments"')).toBeLessThan(h.indexOf('data-section="credit-history"'));
  });
  it("no payments: no payments section", async () => {
    expect(await render()).not.toContain('data-section="payments"');
  });
  it("purchases are not pushed off by per-ad rows: money rows and per-ad rows are read separately", async () => {
    await render();
    const wheres = db.creditLedger.findMany.mock.calls.map((c) => JSON.stringify((c[0] as { where: unknown }).where));
    expect(wheres.some((w) => w.includes('"notIn":["reserve","release"]'))).toBe(true);
  });
});

describe("/ads/billing questions", () => {
  it("has a 'Write to us' mailto with the support address", async () => {
    const h = await render();
    expect(h).toContain('href="mailto:hello@getkomendly.com"');
    expect(text(h)).toContain("Questions? Write to us");
  });
});

describe("/ads/billing: the 'unlocked' card is true", () => {
  it("?bought=unlock_pack with no confirmed payment: no 'unlocked' card, a self-refreshing notice instead", async () => {
    state.sync = "unpaid";
    const t = text(await render({ checkout: "success", bought: "unlock_pack", session_id: "cs_test_123456789012345678901234" }));
    expect(t).not.toContain("UNLOCKED_CARD");
    expect(t).toContain("Stripe is still confirming your payment.");
    expect(t).toContain("This page updates by itself.");
  });
  it("?bought=unlock_pack typed by hand (nothing to confirm): no unlocked card", async () => {
    expect(text(await render({ checkout: "success", bought: "unlock_pack" }))).not.toContain("UNLOCKED_CARD");
  });
  it("paid and on the account: the card shows", async () => {
    state.sync = "fulfilled";
    db.creditLedger.findMany.mockImplementation(async (a?: unknown) => {
      const reason = (a as { where?: { reason?: unknown } } | undefined)?.where?.reason as { in?: string[] } | string | undefined;
      return typeof reason === "object" && reason?.in ? [] : [{ id: "l1", note: "unlock_pack", delta: 3, balanceAfter: 13, reason: "topup", stripeRef: "checkout:cs_1", createdAt: new Date("2026-12-02T00:00:00Z") }];
    });
    expect(text(await render({ checkout: "success", bought: "unlock_pack", session_id: "cs_test_123456789012345678901234" }))).toContain("UNLOCKED_CARD");
  });
});
