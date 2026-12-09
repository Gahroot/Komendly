import { describe, expect, it } from "vitest";
import { computeEconomics, netRefunds, type EconomicsInput, type PaymentFact } from "../economics";

const at = new Date("2026-11-30");
const pay = (workspaceId: string, amountCents: number): PaymentFact => ({ workspaceId, at, amountCents, recurring: false });

describe("netRefunds", () => {
  it("counts a refund recorded twice (self-serve re_ row + webhook ch_:amount row) once, capped at what was paid", () => {
    const r = netRefunds([
      { id: "a", workspaceId: "w1", stripeRefundId: "re_1", amountCents: 9700 },
      { id: "b", workspaceId: "w1", stripeRefundId: "ch_1:9700", amountCents: 9700 },
    ], [pay("w1", 9700), pay("w2", 900)]);
    expect(r).toEqual({ refundCount: 1, refundCents: 9700 });
  });
  it("dedupes the same Stripe id, keeps distinct partial refunds, ignores zero-amount (credit-only) rows", () => {
    const r = netRefunds([
      { id: "a", workspaceId: "w1", stripeRefundId: "re_1", amountCents: 2000 },
      { id: "b", workspaceId: "w1", stripeRefundId: "re_1", amountCents: 2000 },
      { id: "c", workspaceId: "w1", stripeRefundId: "re_2", amountCents: 3000 },
      { id: "d", workspaceId: "w1", stripeRefundId: null, amountCents: 0 },
    ], [pay("w1", 9700)]);
    expect(r).toEqual({ refundCount: 2, refundCents: 5000 });
  });
  it("revenue.netCents is gross minus refunds", () => {
    const payments = [pay("w1", 9700), pay("w2", 900), pay("w3", 2700)];
    const i: EconomicsInput = { now: new Date("2026-12-07"), windowDays: 90, visits: [], signups: [], payments, subscribers: [], churned: 0, ...netRefunds([{ id: "a", workspaceId: "w1", stripeRefundId: "re_1", amountCents: 9700 }, { id: "b", workspaceId: "w1", stripeRefundId: "ch_1:9700", amountCents: 9700 }], payments), generationCentsByWorkspace: {}, klyCents: 0, metaSpendCents: 0, infraMonthlyCents: 0 };
    const e = computeEconomics(i);
    expect(e.revenue.allTimeCents).toBe(13300);
    expect(e.revenue.netCents).toBe(3600);
    expect(e.payingCustomers).toBe(3); // refunds alone don't remove a customer; the loader says who was fully refunded
  });
  it("payingCustomers excludes fully refunded workspaces but keeps an active subscriber", () => {
    const payments = [pay("w1", 9700), pay("w2", 900), pay("w3", 2700)];
    const base = { now: new Date("2026-12-07"), windowDays: 90, visits: [], signups: [], payments, churned: 0, refundCount: 1, refundCents: 9700, generationCentsByWorkspace: {}, klyCents: 0, metaSpendCents: 0, infraMonthlyCents: 0 };
    expect(computeEconomics({ ...base, subscribers: [], refundedWorkspaces: ["w1"] }).payingCustomers).toBe(2);
    expect(computeEconomics({ ...base, subscribers: [{ workspaceId: "w1", monthlyCents: 9700, since: at }], refundedWorkspaces: ["w1"] }).payingCustomers).toBe(3);
  });
});

import { outcomeCounts } from "../economics";
import { diagnoseConstraint } from "../constraints";
describe("customer outcomes step", () => {
  it("counts paying customers with a verified result", () => {
    expect(outcomeCounts(["a", "b", "c", "d"], ["b", "x"])).toEqual({ outcomesVerified: 1, outcomesEligible: 4 });
  });
  it("is ranked as a constraint with honest confidence", () => {
    const rate = { value: null, successes: 0, n: 0, lo: null, hi: null, confidence: "insufficient" as const };
    const ranked = diagnoseConstraint({
      windowDays: 90, payingCustomers: 4,
      funnel: { visitors: 1677, signups: 104, activated: 79, firstPurchases: 4, upsellShown: 0, upsellBought: 0, subscribers: 0, day30Retained: 0, day30Eligible: 0, deliveryDone: 79, deliveryTotal: 104, outcomesVerified: 0, outcomesEligible: 4 },
      rates: { visitToSignup: rate, signupToActivated: rate, activatedToPurchase: rate, signupToPurchase: rate, upsellShownToBought: rate, upsellBoughtToSubscriber: rate, day30Retention: rate },
      payback30: { ratio: null, n: 0 } as never, ltgpToCac: { ratio: null, confidence: "insufficient" } as never,
    });
    const o = ranked.find((c) => c.key === "outcomes")!;
    expect(o.evidence).toContain("0/4 paying customers have a verified result");
    expect(o.confidence).toBe("insufficient");
    expect(ranked[0]!.key).toBe("traffic");
  });
});

import { isTestPayment } from "../economics";
describe("revenue inputs exclude Stripe test mode", () => {
  it("drops livemode=false and cs_test_ sessions, keeps live and legacy rows", () => {
    expect(isTestPayment({ livemode: false, amountCents: 900 })).toBe(true);
    expect(isTestPayment({ checkoutSessionId: "cs_test_1" })).toBe(true);
    expect(isTestPayment({ checkoutSessionId: "cs_live_1", livemode: true })).toBe(false);
    expect(isTestPayment({ invoiceId: "in_1", amountCents: 19700 })).toBe(false);
  });
});
