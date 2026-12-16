// The words the billing page and account menu use for plans and payments: pure, real data only.
import { describe, expect, it } from "vitest";
import { accountPlanChip, accountPlanLine, classifyTopups, paymentRows, planCardView, shortDate } from "../billing-view";
import { liveSubscriptionOf } from "../billing-view-server";

const now = new Date("2026-12-02T12:00:00Z");
const none = { unlockedPack: false, boughtCredits: false, editPassEnds: null };
const free = { paid: false, planName: null, subscriptionStatus: "none", currentPeriodEnd: null, canceledAt: null, trialUsedAt: null, live: null, now, ...none };
const paid = { ...free, paid: true, planName: "Ozzy Ad Department", subscriptionStatus: "active", currentPeriodEnd: new Date("2027-01-05T00:00:00Z") };

describe("shortDate", () => {
  it("'Jan 5' this year, with the year otherwise", () => {
    expect(shortDate(new Date("2026-12-20T00:00:00Z"), now)).toBe("Dec 20");
    expect(shortDate(new Date("2027-01-05T00:00:00Z"), now)).toBe("Jan 5, 2027");
  });
});

describe("planCardView", () => {
  it("free, nothing bought", () => {
    expect(planCardView(free)).toMatchObject({ title: "Free plan", badge: "free ads", line: "Pick a plan below to make more ads and videos." });
    expect(planCardView({ ...free, trialUsedAt: now }).badge).toBe("free ads used");
  });
  it("$9 buyer: 'Pack unlocked', never 'Free plan'", () => {
    const v = planCardView({ ...free, unlockedPack: true });
    expect(v.title).toBe("Pack unlocked");
    expect(v.line).not.toMatch(/Pick a plan below to make more/);
  });
  it("editor pass: 'Editor pass until <date>'", () => {
    expect(planCardView({ ...free, editPassEnds: new Date("2027-01-01T00:00:00Z") }).line).toContain("Editor pass until Jan 1, 2027.");
    expect(planCardView({ ...free, unlockedPack: true, editPassEnds: new Date("2026-12-20T00:00:00Z") }).line).toContain("Editor pass until Dec 20.");
  });
  it("credit pack buyer", () => {
    expect(planCardView({ ...free, boughtCredits: true }).title).toBe("Credit pack");
  });
  it("paid: renews; cancel_at_period_end: ends + keep until then; Stripe unreachable (live null): renews", () => {
    expect(planCardView(paid).line).toBe("Renews Jan 5, 2027");
    const ending = planCardView({ ...paid, live: { cancelAtPeriodEnd: true, endsAt: new Date("2027-01-05T00:00:00Z") } });
    expect(ending.line).toBe("Ends Jan 5, 2027. You keep your plan until then.");
    expect(ending.endingSoon).toBe(true);
    expect(planCardView({ ...paid, live: { cancelAtPeriodEnd: false, endsAt: new Date("2027-01-05T00:00:00Z") } }).line).toBe("Renews Jan 5, 2027");
    expect(planCardView({ ...paid, subscriptionStatus: "past_due" }).badge).toBe("payment due");
  });
  it("ended: 'Canceled on <date>'", () => {
    const v = planCardView({ ...free, planName: "Ozzy Ad Department", subscriptionStatus: "canceled", canceledAt: new Date("2026-11-20T00:00:00Z") });
    expect(v).toMatchObject({ title: "Ozzy Ad Department", badge: "canceled" });
    expect(v.line).toContain("Canceled on Nov 20.");
  });
});

describe("account menu line", () => {
  it("plan, pack, pass, free", () => {
    expect(accountPlanLine({ planLabel: "Starter", isPaid: true })).toBe("Starter plan");
    expect(accountPlanLine({ planLabel: "Free", isPaid: false })).toBe("Free plan");
    expect(accountPlanLine({ planLabel: "Free", isPaid: false, packUnlocked: true })).toBe("Pack unlocked");
    expect(accountPlanLine({ planLabel: "Free", isPaid: false, editPassUntil: "2026-12-20T00:00:00.000Z", now })).toBe("Editor pass until Dec 20");
    expect(accountPlanChip({ planLabel: "Free", isPaid: false, packUnlocked: true })).toBe("Pack unlocked");
    expect(accountPlanChip({ planLabel: "Free", isPaid: false })).toBe("Free");
  });
});

describe("classifyTopups", () => {
  it("the unlock by its note, credit packs by theirs, zero-credit rows ignored", () => {
    expect(classifyTopups([{ note: "unlock_pack", delta: 3 }])).toEqual({ unlockedPack: true, boughtCredits: false });
    expect(classifyTopups([{ note: "top-up (30)", delta: 30 }])).toEqual({ unlockedPack: false, boughtCredits: true });
    expect(classifyTopups([{ note: "editor_pass", delta: 0 }])).toEqual({ unlockedPack: false, boughtCredits: false });
  });
});

describe("paymentRows", () => {
  const ev = (name: string, at: string, props: Record<string, unknown>) => ({ name, createdAt: new Date(at), props });
  it("real stored amounts, newest first, $0 and foreign-currency rows left out, receipt links by session/invoice", () => {
    const rows = paymentRows([
      ev("purchased", "2026-11-01T00:00:00Z", { checkoutSessionId: "cs_live_a", kind: "offer", key: "launch_department", amountCents: 9700, currency: "usd" }),
      ev("purchased", "2026-12-01T00:00:00Z", { checkoutSessionId: "cs_live_b", kind: "topup", key: "unlock_pack", amountCents: 900, currency: "usd" }),
      ev("purchased", "2026-12-01T01:00:00Z", { checkoutSessionId: "cs_live_c", kind: "plan", key: "starter", amountCents: 0, currency: "usd" }),
      ev("purchased", "2026-12-01T02:00:00Z", { checkoutSessionId: "cs_live_d", kind: "topup", key: "unlock_pack", amountCents: 900, currency: "eur" }),
      ev("renewed", "2026-12-02T00:00:00Z", { plan: "ad_department", invoiceId: "in_1", amountCents: 19700 }),
    ]);
    expect(rows.map((r) => [r.label, r.amountCents])).toEqual([["Ozzy Ad Department renewal", 19700], ["Unlock this pack", 900], ["Ozzy Ad Department first month", 9700]]);
    expect(rows[0].receiptHref).toBe("/api/ads-billing/receipt?invoice=in_1");
    expect(rows[1].receiptHref).toBe("/api/ads-billing/receipt?session=cs_live_b");
    expect(rows[1].ledgerRef).toBe("checkout:cs_live_b");
  });
  it("an event with no stored amount is not invented", () => {
    expect(paymentRows([ev("purchased", "2026-12-01T00:00:00Z", { kind: "topup", key: "unlock_pack" })])).toEqual([]);
  });
});

describe("liveSubscriptionOf", () => {
  const item = (end: number, interval?: "month" | "year") =>
    ({ data: [{ current_period_end: end, ...(interval ? { price: { recurring: { interval } } } : {}) }] }) as never;
  it("cancel_at_period_end with the item period end", () => {
    expect(liveSubscriptionOf({ cancel_at_period_end: true, cancel_at: null, items: item(1_800_000_000) })).toEqual({ cancelAtPeriodEnd: true, endsAt: new Date(1_800_000_000_000) });
  });
  it("a scheduled cancel date counts too; a running plan does not", () => {
    expect(liveSubscriptionOf({ cancel_at_period_end: false, cancel_at: 1_800_000_500, items: item(1_800_000_000) }).cancelAtPeriodEnd).toBe(true);
    expect(liveSubscriptionOf({ cancel_at_period_end: false, cancel_at: null, items: item(1_800_000_000) }).cancelAtPeriodEnd).toBe(false);
  });
  it("extracts monthly and annual recurring intervals from Stripe price", () => {
    expect(liveSubscriptionOf({ cancel_at_period_end: false, cancel_at: null, items: item(1_800_000_000, "year") })).toEqual({
      cancelAtPeriodEnd: false,
      endsAt: new Date(1_800_000_000_000),
      interval: "year",
    });
    expect(liveSubscriptionOf({ cancel_at_period_end: false, cancel_at: null, items: item(1_800_000_000, "month") }).interval).toBe("month");
  });
});
