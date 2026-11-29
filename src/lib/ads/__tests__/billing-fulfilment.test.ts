// Payment -> entitlement: the success-page sync and the webhook share one idempotent fulfilment, so a late webhook, a
// replay, or both arriving in any order grant the $9 unlock / plan credits exactly once.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

const h = vi.hoisted(() => ({ refs: new Map<string, number>(), events: [] as Array<{ name: string; props: Record<string, unknown> }>, ws: true as boolean }));
const grant = (ref: string, delta: number) => {
  if (h.refs.has(ref)) return { applied: false };
  h.refs.set(ref, delta);
  return { applied: true };
};
vi.mock("@/lib/prisma", () => ({
  prisma: {
    adsWorkspace: { findUnique: vi.fn(async () => (h.ws ? { id: "w1", ownerId: "u1", stripeCustomerId: "cus_1", subscriptionStatus: "none", adsPlan: "trial" } : null)), update: vi.fn(async () => ({})) },
    adsEvent: { findFirst: vi.fn(async () => ({ id: "e" })), create: vi.fn(async (a: { data: { name: string; props: Record<string, unknown> } }) => { h.events.push(a.data); return {}; }) },
    creditLedger: { findFirst: vi.fn(async () => null) },
  },
}));
vi.mock("../credits", () => ({
  grantSubscriptionCredits: vi.fn(async (_w: string, inv: string, c: number) => grant(inv, c)),
  grantTopup: vi.fn(async (_w: string, ref: string, c: number) => grant(ref, c)),
  refundCredits: vi.fn(), grantUnlimitedWeek: vi.fn(), endUnlimitedWeek: vi.fn(), upgradeTopUpCredits: vi.fn(() => 0),
  applyCreditMutation: vi.fn(async (m: { stripeRef: string; delta: number }) => grant(m.stripeRef, m.delta)),
}));
vi.mock("../events", () => ({ trackAdsEvent: vi.fn(async () => undefined) }));
vi.mock("../commissions", () => ({ commissionsForStripeEvent: vi.fn(async () => undefined) }));
vi.mock("../payment-alert", () => ({ adsPaymentAlert: vi.fn(async () => undefined) }));
vi.mock("../referral-billing", () => ({ isTrialStartInvoice: () => false, recordFreeMonthClaim: vi.fn(async () => undefined), statusAfterCheckout: () => "active" }));
vi.mock("@/lib/offer-intel/server", () => ({ recordOfferConversions: vi.fn(async () => undefined) }));
vi.mock("@/lib/growth/checkout-recovery", () => ({ recordCheckoutRecovered: vi.fn(async () => undefined) }));
vi.mock("@/lib/growth/checkout-recovery-server", () => ({ recordCheckoutSession: vi.fn(async () => undefined) }));
vi.mock("@/lib/growth/winback", () => ({ recordWinbackPayment: vi.fn(async () => undefined), recordPaymentFailed: vi.fn(async () => undefined) }));
vi.mock("../team/stop", () => ({ recordTeamHired: vi.fn(async () => undefined), stopTeamFor: vi.fn(async () => undefined) }));
vi.mock("@/lib/hub/plan-testimonials", async (orig) => ({ ...(await orig<typeof import("@/lib/hub/plan-testimonials")>()), grantPlanTestimonials: vi.fn(async () => ({ status: "duplicate" })) }));

import { handleAdsStripeEvent } from "../billing-webhook";
import { syncAdsCheckout } from "../billing-sync";
import { UNLOCK_PACK, UNLOCK_PACK_NOTE } from "../billing-config";
import { grantTopup } from "../credits";

const unlockSession = (over: Partial<Stripe.Checkout.Session> = {}) =>
  ({ id: "cs_test_1", object: "checkout.session", mode: "payment", payment_status: "paid", customer: "cus_1", livemode: false, amount_total: 900, currency: "usd", invoice: null, metadata: { product: "ads", workspaceId: "w1", kind: "topup", topup: UNLOCK_PACK.key }, ...over }) as unknown as Stripe.Checkout.Session;
const event = (type: string, object: unknown) => ({ id: `evt_${type}`, type, data: { object } }) as unknown as Stripe.Event;
const fakeStripe = (session: Stripe.Checkout.Session, invoice?: Partial<Stripe.Invoice>) =>
  ({ checkout: { sessions: { retrieve: vi.fn(async () => session) } }, invoices: { retrieve: vi.fn(async () => invoice) } }) as unknown as Stripe;

beforeEach(() => {
  h.refs.clear(); h.events = []; h.ws = true;
  vi.mocked(grantTopup).mockClear();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("success-page sync", () => {
  it("grants the $9 unlock before the webhook arrives; the webhook (and its replay) then grant nothing more", async () => {
    expect(await syncAdsCheckout("cs_test_1", "w1", fakeStripe(unlockSession()))).toBe("fulfilled");
    expect(h.refs.get("checkout:cs_test_1")).toBeGreaterThan(0);
    expect(vi.mocked(grantTopup).mock.calls[0]?.[3]).toBe(UNLOCK_PACK_NOTE);
    await handleAdsStripeEvent(event("checkout.session.completed", unlockSession()));
    await handleAdsStripeEvent(event("checkout.session.completed", unlockSession()));
    expect([...h.refs.keys()]).toEqual(["checkout:cs_test_1"]);
  });

  it("never fulfils another workspace's session, bad ids, or unpaid sessions", async () => {
    expect(await syncAdsCheckout("cs_test_1", "w2", fakeStripe(unlockSession()))).toBe("skipped");
    expect(await syncAdsCheckout("../evil", "w1", fakeStripe(unlockSession()))).toBe("skipped");
    expect(await syncAdsCheckout(undefined, "w1", fakeStripe(unlockSession()))).toBe("skipped");
    expect(await syncAdsCheckout("cs_test_1", "w1", fakeStripe(unlockSession({ payment_status: "unpaid" })))).toBe("unpaid");
    expect(h.refs.size).toBe(0);
  });

  it("subscription: grants the first invoice's plan credits once it is paid (same stripeRef as invoice.paid)", async () => {
    const session = unlockSession({ mode: "subscription", invoice: "in_1", subscription: "sub_1", metadata: { product: "ads", workspaceId: "w1", kind: "plan", plan: "starter", interval: "month" } });
    const invoice = { id: "in_1", status: "paid", amount_paid: 2900, billing_reason: "subscription_create", customer: "cus_1", livemode: false, currency: "usd", lines: { data: [] }, parent: { subscription_details: { subscription: "sub_1", metadata: { product: "ads", workspaceId: "w1", plan: "starter" } } } } as unknown as Stripe.Invoice;
    expect(await syncAdsCheckout("cs_test_1", "w1", fakeStripe(session, invoice))).toBe("fulfilled");
    expect(h.refs.get("in_1")).toBeGreaterThan(0);
    await handleAdsStripeEvent(event("invoice.paid", invoice));
    expect([...h.refs.keys()].filter((k) => k === "in_1")).toHaveLength(1);
  });

  it("a Stripe error is logged as checkout_sync_failed (visible), never thrown", async () => {
    const stripe = { checkout: { sessions: { retrieve: vi.fn(async () => { throw new Error("stripe down"); }) } } } as unknown as Stripe;
    expect(await syncAdsCheckout("cs_test_1", "w1", stripe)).toBe("failed");
    expect(h.events).toEqual([expect.objectContaining({ name: "checkout_sync_failed", props: expect.objectContaining({ checkoutSessionId: "cs_test_1", message: "Error: stripe down" }) })]);
  });
});

describe("webhook fulfilment", () => {
  it("delayed payments: async_payment_succeeded unlocks the pack (completed came in unpaid)", async () => {
    await handleAdsStripeEvent(event("checkout.session.completed", unlockSession({ payment_status: "unpaid" })));
    expect(h.refs.size).toBe(0);
    expect(await handleAdsStripeEvent(event("checkout.session.async_payment_succeeded", unlockSession()))).toBe(true);
    expect(h.refs.has("checkout:cs_test_1")).toBe(true);
  });

  it("a paid checkout with no workspace is recorded as checkout_unmatched instead of vanishing", async () => {
    h.ws = false;
    await handleAdsStripeEvent(event("checkout.session.completed", unlockSession()));
    expect(h.events.map((e) => e.name)).toEqual(["checkout_unmatched"]);
  });
});

describe("portal upgrade onto a team plan (RF-027)", () => {
  const sub = (plan: string, status = "active") => ({ id: "sub_1", object: "subscription", status, customer: "cus_1", metadata: { product: "ads", workspaceId: "w1", plan }, items: { data: [{ price: { id: "price_unknown" }, current_period_end: 1_900_000_000 }] }, cancellation_details: null, canceled_at: null });
  it("records team_hired when a subscription update moves onto Growth Autopilot", async () => {
    const { recordTeamHired } = await import("../team/stop");
    vi.mocked(recordTeamHired).mockClear();
    await handleAdsStripeEvent(event("customer.subscription.updated", sub("autopilot")));
    expect(vi.mocked(recordTeamHired)).toHaveBeenCalledWith("w1", "u1", expect.objectContaining({ plan: "autopilot", subscriptionId: "sub_1" }));
  });
  it("does not hire the team for Ad Department, unpaid states or deletes", async () => {
    const { recordTeamHired } = await import("../team/stop");
    vi.mocked(recordTeamHired).mockClear();
    await handleAdsStripeEvent(event("customer.subscription.updated", sub("ad_department")));
    await handleAdsStripeEvent(event("customer.subscription.updated", sub("autopilot", "incomplete")));
    await handleAdsStripeEvent(event("customer.subscription.deleted", sub("autopilot")));
    expect(vi.mocked(recordTeamHired)).not.toHaveBeenCalled();
  });
});
