// Integration tests: fulfilPaidInvoice -> paid_converted.props.offer -> threeMonthsOpen,
// multi-step upgrade credit aggregation, credit-covered renewals, and shared refund idempotency keys.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

const state = vi.hoisted(() => ({
  events: [] as Array<{ name: string; props: Record<string, unknown>; id?: string }>,
  ledger: [] as Array<{ reason: string; delta: number; stripeRef: string; createdAt: Date }>,
  grants: [] as Array<{ ref: string; credits: number }>,
  mutations: [] as Array<{ stripeRef: string; delta: number }>,
  refundCalls: [] as Array<{ refundKey: string; credits: number }>,
  testimonials: [] as Array<{ invoiceId: string; minutes: number }>,
  renewalReports: [] as string[],
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    adsWorkspace: {
      findUnique: vi.fn(async () => ({
        id: "w1",
        ownerId: "u1",
        adsPlan: "ad_department",
        subscriptionStatus: "active",
        stripeSubscriptionId: "sub_1",
        stripeCustomerId: "cus_1",
        suspendedAt: null,
      })),
      update: vi.fn(async () => ({})),
    },
    adsEvent: {
      findFirst: vi.fn(async ({ where }: { where: { name: string } }) =>
        state.events.find((e) => e.name === where.name) ?? null,
      ),
    },
    adsFeatureFlag: { findUnique: vi.fn(async () => null) },
    creditLedger: {
      findFirst: vi.fn(async ({ where }: { where: { reason?: string; note?: string } }) => {
        if (where.note) return null;
        if (where.reason === "expire") return state.ledger.find((r) => r.reason === "expire") ?? null;
        return null;
      }),
      aggregate: vi.fn(async () => ({
        _sum: {
          delta: state.ledger.filter((r) => r.reason === "subscription_grant").reduce((a, b) => a + b.delta, 0),
        },
      })),
    },
    adsRefund: {
      upsert: vi.fn(async ({ create }: { create: { stripeRefundId: string | null; credits: number } }) => ({
        id: "db_refund_id_1",
        ...create,
      })),
      update: vi.fn(async () => ({})),
    },
  },
}));
vi.mock("@/lib/shopify/billing-mode", () => ({ shopifyBillingFor: async () => null }));
vi.mock("../events", () => ({
  trackAdsEvent: vi.fn(async (name: string, data: { id?: string; props: Record<string, unknown> }) => {
    state.events.push({ name, props: data.props, id: data.id });
  }),
}));
vi.mock("../credits", async (orig) => {
  const actual = await orig<typeof import("../credits")>();
  return {
    ...actual,
    grantSubscriptionCredits: vi.fn(async (_w: string, ref: string, credits: number) => {
      state.grants.push({ ref, credits });
      return { applied: true, delta: credits, balance: credits };
    }),
    applyCreditMutation: vi.fn(async (m: { stripeRef: string; delta: number }) => {
      state.mutations.push(m);
      return { applied: true, delta: m.delta, balance: m.delta };
    }),
    refundCredits: vi.fn(async (_w: string, refundKey: string, credits: number) => {
      state.refundCalls.push({ refundKey, credits });
      return { applied: true, delta: -credits, balance: 0 };
    }),
  };
});
vi.mock("../payment-alert", () => ({ adsPaymentAlert: vi.fn(async () => undefined) }));
vi.mock("../commissions", async (orig) => {
  const actual = await orig<typeof import("../commissions")>();
  return { ...actual, commissionsForStripeEvent: vi.fn(async () => undefined) };
});
vi.mock("@/lib/offer-intel/server", () => ({ recordOfferConversions: vi.fn(async () => undefined) }));
vi.mock("@/lib/growth/checkout-recovery", () => ({ recordCheckoutRecovered: vi.fn(async () => undefined) }));
vi.mock("@/lib/growth/checkout-recovery-server", () => ({ recordCheckoutSession: vi.fn(async () => undefined) }));
vi.mock("@/lib/growth/winback", () => ({ recordWinbackPayment: vi.fn(async () => undefined), recordPaymentFailed: vi.fn(async () => undefined) }));
vi.mock("../team/stop", () => ({ recordTeamHired: vi.fn(async () => undefined), stopTeamFor: vi.fn(async () => undefined) }));
vi.mock("@/lib/hub/plan-testimonials", async (orig) => ({
  ...(await orig<typeof import("@/lib/hub/plan-testimonials")>()),
  grantPlanTestimonials: vi.fn(async (_db: unknown, _u: string, invoiceId: string, minutes: number) => {
    state.testimonials.push({ invoiceId, minutes });
    return { status: "granted" as const, granted: minutes, expired: 0 };
  }),
}));
vi.mock("@/lib/owner-growth/report-server", () => ({
  queueRenewalReport: vi.fn(async (_w: string, invoiceId: string) => {
    state.renewalReports.push(invoiceId);
  }),
}));
vi.mock("../billing-stripe", () => ({
  getAdsStripe: () => ({
    refunds: { create: vi.fn(async () => ({ id: "re_shared_1" })) },
  }),
}));

import { fulfilPaidInvoice } from "../billing-webhook";
import { threeMonthsOpen } from "../three-months-server";
import { issueAdsRefund } from "../billing-admin";
import { getPlan } from "../billing-config";

beforeEach(() => {
  state.events = [];
  state.ledger = [];
  state.grants = [];
  state.mutations = [];
  state.refundCalls = [];
  state.testimonials = [];
  state.renewalReports = [];
  process.env.STRIPE_ADS_AD_DEPARTMENT_PRICE_ID = "price_dept_live";
  process.env.STRIPE_ADS_AGENCY_PRICE_ID = "price_agency_live";
});

describe("billing-webhook -> three-months integration & edge cases", () => {
  it("records coupon offer launch_department on paid_converted while keeping full plan credits, opening $397 offer", async () => {
    const inv = {
      id: "in_97_1",
      billing_reason: "subscription_create",
      amount_paid: 9700,
      total: 9700,
      starting_balance: 0,
      ending_balance: 0,
      total_taxes: [],
      currency: "usd",
      livemode: true,
      customer: "cus_1",
      parent: {
        subscription_details: {
          subscription: "sub_1",
          metadata: { product: "ads", workspaceId: "w1", plan: "ad_department", offer: "launch_department" },
        },
      },
      lines: { data: [{ amount: 19700, pricing: { price_details: { price: "price_dept_live" } }, period: { end: 1_800_000_000 } }] },
    } as unknown as Stripe.Invoice;

    await fulfilPaidInvoice(inv);
    expect(state.grants[0]?.credits).toBe(getPlan("ad_department")!.monthlyCredits);
    const converted = state.events.find((e) => e.name === "paid_converted");
    expect(converted?.props.offer).toBe("launch_department");

    const ws = { id: "w1", ownerId: "u1", adsPlan: "ad_department", subscriptionStatus: "active", stripeSubscriptionId: "sub_1", stripeCustomerId: "cus_1", suspendedAt: null } as never;
    const paidRow = { createdAt: new Date("2026-12-29T14:00:00Z"), props: converted!.props };
    expect(await threeMonthsOpen(ws, new Date("2026-12-29T15:00:00Z"), { paid: paidRow, bought: false })).toBe(true);
  });

  it("queues renewal reports and Agency testimonials when renewal invoice is paid by Stripe credit balance", async () => {
    state.events.push({ name: "paid_converted", props: { invoiceId: "in_first", amountCents: 9700 } });
    const inv = {
      id: "in_prepaid_renew",
      billing_reason: "subscription_cycle",
      amount_paid: 0,
      total: 49700,
      starting_balance: -59100,
      ending_balance: -9400,
      currency: "usd",
      livemode: true,
      customer: "cus_1",
      parent: {
        subscription_details: {
          subscription: "sub_1",
          metadata: { product: "ads", workspaceId: "w1", plan: "agency" },
        },
      },
      lines: { data: [{ amount: 49700, pricing: { price_details: { price: "price_agency_live" } }, period: { end: 1_800_000_000 } }] },
    } as unknown as Stripe.Invoice;

    await fulfilPaidInvoice(inv);
    expect(state.renewalReports).toEqual(["in_prepaid_renew"]);
    expect(state.testimonials).toEqual([{ invoiceId: "in_prepaid_renew", minutes: 3 }]);
  });

  it("sums all subscription_grant rows in the period on multi-step upgrade instead of only the latest delta", async () => {
    state.events.push({ name: "paid_converted", props: { invoiceId: "in_first", amountCents: 4900 } });
    state.ledger.push(
      { reason: "subscription_grant", delta: 60, stripeRef: "in_1", createdAt: new Date("2026-12-01T00:00:00Z") },
      { reason: "subscription_grant", delta: 1140, stripeRef: "in_2", createdAt: new Date("2026-12-05T00:00:00Z") },
    );
    const inv = {
      id: "in_upg_2",
      billing_reason: "subscription_update",
      amount_paid: 10000,
      total: 10000,
      starting_balance: 0,
      ending_balance: 0,
      currency: "usd",
      livemode: false,
      customer: "cus_1",
      parent: {
        subscription_details: {
          subscription: "sub_1",
          metadata: { product: "ads", workspaceId: "w1", plan: "ad_department" },
        },
      },
      lines: { data: [{ amount: 19700, pricing: { price_details: { price: "price_dept_live" } }, period: { end: 1_800_000_000 } }] },
    } as unknown as Stripe.Invoice;

    await fulfilPaidInvoice(inv);
    const agencyCredits = getPlan("ad_department")!.monthlyCredits;
    const expectedExtra = Math.max(0, agencyCredits - 1200);
    if (expectedExtra === 0) {
      expect(state.mutations).toHaveLength(0);
    } else {
      expect(state.mutations[0]?.delta).toBe(expectedExtra);
    }
  });

  it("uses stripeRefundId (not DB row id) as refundCredits key in issueAdsRefund to prevent double clawback", async () => {
    const r = await issueAdsRefund({
      workspaceId: "w1",
      actorId: "admin1",
      amountCents: 1900,
      credits: 10,
      viaStripe: true,
      chargeId: "ch_1",
    });
    expect(r.ok).toBe(true);
    expect(state.refundCalls).toEqual([{ refundKey: "re_shared_1", credits: 10 }]);
  });
});
