// Editor pass, payment -> entitlement -> refund, with the REAL credits.ts / billing-webhook.ts / billing-sync.ts / edit-access.ts
// over an in-memory prisma (a ledger with a unique stripeRef, like the real one). Only Stripe and side-effect modules are faked.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

type Row = { id: string; workspaceId: string; delta: number; balanceAfter: number; reason: string; stripeRef: string | null; note: string | null; createdAt: Date };
const h = vi.hoisted(() => ({
  clock: 0,
  rows: [] as Row[],
  ws: {} as Record<string, unknown>,
  events: [] as Array<{ name: string; props: Record<string, unknown> }>,
  refunds: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/prisma", () => {
  const prisma = {
    $transaction: async (fn: (tx: unknown) => unknown) => fn(prisma),
    $queryRaw: async () => [{ creditBalance: h.ws.creditBalance, unlimitedUntil: h.ws.unlimitedUntil ?? null }],
    adsWorkspace: {
      findUnique: async (q: { where: { id?: string; stripeCustomerId?: string } }) => (q.where.id === h.ws.id || q.where.stripeCustomerId === h.ws.stripeCustomerId ? { ...h.ws } : null),
      update: async (q: { data: Record<string, unknown> }) => { Object.assign(h.ws, q.data); return { ...h.ws }; },
    },
    creditLedger: {
      findUnique: async (q: { where: { stripeRef: string } }) => h.rows.find((r) => r.stripeRef === q.where.stripeRef) ?? null,
      create: async (q: { data: Omit<Row, "id" | "createdAt"> }) => {
        if (q.data.stripeRef && h.rows.some((r) => r.stripeRef === q.data.stripeRef)) throw new Error("unique stripeRef");
        const row = { ...q.data, id: `l${h.rows.length + 1}`, createdAt: new Date(h.clock) } as Row;
        h.rows.push(row);
        return row;
      },
      findFirst: async (q: { where: { workspaceId: string; note?: string } }) => [...h.rows].reverse().find((r) => r.workspaceId === q.where.workspaceId && (!q.where.note || r.note === q.where.note)) ?? null,
      findMany: async (q: { where: { note: { in: string[] }; createdAt: { gte: Date } } }) => h.rows.filter((r) => r.note && q.where.note.in.includes(r.note) && r.createdAt >= q.where.createdAt.gte).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
    },
    adsEvent: { findFirst: async (q: { where: { name: string; props?: { path: string[]; equals: unknown } } }) => h.events.find((e) => e.name === q.where.name && (!q.where.props || e.props[q.where.props.path[0]!] === q.where.props.equals)) ?? null, create: async (a: { data: { name: string; props: Record<string, unknown> } }) => { h.events.push(a.data); return {}; } },
    adsRefund: {
      findFirst: async (q?: { where?: { stripeRefundId?: string | { in: string[] } } }) => {
        const w = q?.where?.stripeRefundId;
        if (!w) return h.refunds[0] ?? null;
        if (typeof w === "string") return h.refunds.find((r) => r.stripeRefundId === w) ?? null;
        return h.refunds.find((r) => typeof r.stripeRefundId === "string" && w.in.includes(r.stripeRefundId)) ?? null;
      },
      findMany: async (q?: { where?: { stripeRefundId?: { in: string[] } } }) => {
        const ids = q?.where?.stripeRefundId?.in;
        if (!ids) return [...h.refunds];
        return h.refunds.filter((r) => typeof r.stripeRefundId === "string" && ids.includes(r.stripeRefundId));
      },
      upsert: async (a: { where: { stripeRefundId: string }; create: Record<string, unknown> }) => {
        const existing = h.refunds.find((r) => r.stripeRefundId === a.where.stripeRefundId);
        if (existing) return existing;
        h.refunds.push(a.create);
        return a.create;
      },
    },
  };
  return { prisma };
});
vi.mock("../events", () => ({ trackAdsEvent: vi.fn(async (name: string, d: { props: Record<string, unknown> }) => { h.events.push({ name, props: d.props }); }) }));
vi.mock("../commissions", () => ({ commissionsForStripeEvent: vi.fn(async () => undefined) }));
vi.mock("../payment-alert", () => ({ adsPaymentAlert: vi.fn(async () => undefined) }));
vi.mock("../delivery-server", () => ({ recordDeliveryIssue: vi.fn(async () => undefined) }));
vi.mock("../referral-billing", () => ({ isTrialStartInvoice: () => false, recordFreeMonthClaim: vi.fn(async () => undefined), statusAfterCheckout: () => "active" }));
vi.mock("@/lib/offer-intel/server", () => ({ recordOfferConversions: vi.fn(async () => undefined) }));
vi.mock("@/lib/growth/checkout-recovery", () => ({ recordCheckoutRecovered: vi.fn(async () => undefined) }));
vi.mock("@/lib/growth/checkout-recovery-server", () => ({ recordCheckoutSession: vi.fn(async () => undefined) }));
vi.mock("@/lib/growth/winback", () => ({ recordWinbackPayment: vi.fn(async () => undefined), recordPaymentFailed: vi.fn(async () => undefined) }));
vi.mock("../team/stop", () => ({ recordTeamHired: vi.fn(async () => undefined), stopTeamFor: vi.fn(async () => undefined) }));

import { handleAdsStripeEvent } from "../billing-webhook";
import { syncAdsCheckout } from "../billing-sync";
import { canEditAds } from "../edit-access";
import { EDITOR_PASS, EDITOR_PASS_PRICE_CENTS, EDITOR_PASS_REFUNDED_NOTE } from "../billing-config";
import { EDIT_PASS_DAYS, EDIT_PASS_NOTE } from "../edit-contract";

const DAY = 86_400_000;
const T0 = new Date("2026-12-01T10:00:00Z").getTime();
const session = (id: string, over: Partial<Stripe.Checkout.Session> = {}) =>
  ({ id, object: "checkout.session", mode: "payment", payment_status: "paid", customer: "cus_1", livemode: false, amount_total: EDITOR_PASS_PRICE_CENTS, currency: "usd", invoice: null, metadata: { product: "ads", workspaceId: "w1", kind: "topup", topup: EDITOR_PASS.key }, ...over }) as unknown as Stripe.Checkout.Session;
const event = (type: string, object: unknown) => ({ id: `evt_${type}_${Math.random()}`, type, data: { object } }) as unknown as Stripe.Event;
const fakeStripe = (s: Stripe.Checkout.Session) => ({ checkout: { sessions: { retrieve: vi.fn(async () => s) } }, invoices: { retrieve: vi.fn() } }) as unknown as Stripe;
const charge = (over: Record<string, unknown> = {}) => ({ id: "ch_1", object: "charge", customer: "cus_1", amount: EDITOR_PASS_PRICE_CENTS, amount_refunded: EDITOR_PASS_PRICE_CENTS, refunded: true, created: Math.floor(T0 / 1000), metadata: { product: "ads", workspaceId: "w1", kind: "topup", topup: EDITOR_PASS.key }, refunds: { data: [{ id: "re_1" }] }, ...over });
const passRows = () => h.rows.filter((r) => r.note === EDIT_PASS_NOTE);

beforeEach(() => {
  h.clock = T0; h.rows = []; h.events = []; h.refunds = [];
  h.ws = { id: "w1", ownerId: "u1", stripeCustomerId: "cus_1", adsPlan: "trial", subscriptionStatus: "none", suspendedAt: null, unlimitedUntil: null, creditBalance: 7 };
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("editor pass fulfilment", () => {
  it("a free workspace cannot edit until the pass is paid", async () => {
    expect(await canEditAds("w1")).toEqual({ allowed: false, reason: "none" });
  });

  it("success-page sync, then webhook + replays: ONE 0-credit topup row, credits untouched, editing on", async () => {
    expect(await syncAdsCheckout("cs_test_pass1", "w1", fakeStripe(session("cs_test_pass1")))).toBe("fulfilled");
    await handleAdsStripeEvent(event("checkout.session.completed", session("cs_test_pass1")));
    await handleAdsStripeEvent(event("checkout.session.async_payment_succeeded", session("cs_test_pass1")));
    expect(passRows()).toHaveLength(1);
    expect(passRows()[0]).toMatchObject({ reason: "topup", delta: 0, balanceAfter: 7, stripeRef: "checkout:cs_test_pass1", note: EDIT_PASS_NOTE });
    expect(h.ws.creditBalance).toBe(7);
    expect(await canEditAds("w1")).toEqual({ allowed: true, reason: "pass" });
    // One "purchased" event for the money, with the $19 on it (revenue / first-10 / ecosystems read this).
    const purchased = h.events.filter((e) => e.name === "purchased");
    expect(purchased).toHaveLength(1);
    expect(purchased[0]!.props).toMatchObject({ checkoutSessionId: "cs_test_pass1", kind: "topup", key: "editor_pass", amountCents: 1900 });
  });

  it("webhook first, then the success page: still one row", async () => {
    await handleAdsStripeEvent(event("checkout.session.completed", session("cs_test_pass2")));
    expect(await syncAdsCheckout("cs_test_pass2", "w1", fakeStripe(session("cs_test_pass2")))).toBe("fulfilled");
    expect(passRows()).toHaveLength(1);
  });

  it("an unpaid (delayed method) session grants nothing; another workspace's session is never fulfilled here", async () => {
    expect(await syncAdsCheckout("cs_test_pass3", "w1", fakeStripe(session("cs_test_pass3", { payment_status: "unpaid" })))).toBe("unpaid");
    expect(await syncAdsCheckout("cs_test_pass3", "w2", fakeStripe(session("cs_test_pass3")))).toBe("skipped");
    await handleAdsStripeEvent(event("checkout.session.completed", session("cs_test_pass3", { payment_status: "unpaid" })));
    expect(passRows()).toHaveLength(0);
    expect(await canEditAds("w1")).toEqual({ allowed: false, reason: "none" });
  });

  it("the pass ends after EDIT_PASS_DAYS", async () => {
    await handleAdsStripeEvent(event("checkout.session.completed", session("cs_test_pass4")));
    vi.setSystemTime(T0 + (EDIT_PASS_DAYS - 1) * DAY);
    expect((await canEditAds("w1")).allowed).toBe(true);
    vi.setSystemTime(T0 + (EDIT_PASS_DAYS + 1) * DAY);
    expect((await canEditAds("w1")).allowed).toBe(false);
  });
});

describe("editor pass refund", () => {
  it("charge.refunded voids the pass (no credit claw-back), once per refund, whoever issued it", async () => {
    await handleAdsStripeEvent(event("checkout.session.completed", session("cs_test_pass5")));
    expect((await canEditAds("w1")).allowed).toBe(true);
    h.clock = T0 + DAY; vi.setSystemTime(h.clock);
    await handleAdsStripeEvent(event("charge.refunded", charge()));
    await handleAdsStripeEvent(event("charge.refunded", charge())); // replay
    expect(h.rows.filter((r) => r.note === EDITOR_PASS_REFUNDED_NOTE)).toHaveLength(1);
    expect(h.rows.find((r) => r.note === EDITOR_PASS_REFUNDED_NOTE)).toMatchObject({ reason: "refund", delta: 0, stripeRef: "refund:editor_pass:re_1" });
    expect(h.ws.creditBalance).toBe(7);
    expect(await canEditAds("w1")).toEqual({ allowed: false, reason: "none" });
    expect(h.refunds[0]).toMatchObject({ credits: 0, amountCents: 1900 });
  });

  it("a buyer who gets a refund can buy again: the new pass is live", async () => {
    await handleAdsStripeEvent(event("checkout.session.completed", session("cs_test_a")));
    h.clock = T0 + DAY; vi.setSystemTime(h.clock);
    await handleAdsStripeEvent(event("charge.refunded", charge()));
    h.clock = T0 + 2 * DAY; vi.setSystemTime(h.clock);
    await handleAdsStripeEvent(event("checkout.session.completed", session("cs_test_b")));
    expect(await canEditAds("w1")).toEqual({ allowed: true, reason: "pass" });
  });

  it("a late refund of an OLD, expired pass does not end a newer pass", async () => {
    await handleAdsStripeEvent(event("checkout.session.completed", session("cs_test_old")));
    h.clock = T0 + 40 * DAY; vi.setSystemTime(h.clock);
    await handleAdsStripeEvent(event("checkout.session.completed", session("cs_test_new")));
    expect((await canEditAds("w1")).allowed).toBe(true);
    h.clock = T0 + 45 * DAY; vi.setSystemTime(h.clock);
    await handleAdsStripeEvent(event("charge.refunded", charge({ id: "ch_old", refunds: { data: [{ id: "re_old" }] } })));
    expect(h.rows.filter((r) => r.note === EDITOR_PASS_REFUNDED_NOTE)).toHaveLength(0);
    expect(await canEditAds("w1")).toEqual({ allowed: true, reason: "pass" });
  });

  it("a refund of some other top-up never touches the pass", async () => {
    await handleAdsStripeEvent(event("checkout.session.completed", session("cs_test_pass6")));
    await handleAdsStripeEvent(event("charge.refunded", charge({ metadata: { product: "ads", workspaceId: "w1", kind: "topup", topup: "unlock_pack" }, refunds: { data: [{ id: "re_9" }] } })));
    expect(h.rows.filter((r) => r.note === EDITOR_PASS_REFUNDED_NOTE)).toHaveLength(0);
    expect((await canEditAds("w1")).allowed).toBe(true);
  });
});

describe("plan ends", () => {
  it("canceling the subscription removes editing (no pass bought)", async () => {
    Object.assign(h.ws, { adsPlan: "ad_department", subscriptionStatus: "active", stripeSubscriptionId: "sub_1" });
    expect(await canEditAds("w1")).toEqual({ allowed: true, reason: "subscription" });
    const sub = { id: "sub_1", status: "canceled", customer: "cus_1", metadata: { product: "ads", workspaceId: "w1", plan: "ad_department" }, items: { data: [] }, canceled_at: null, cancellation_details: null };
    await handleAdsStripeEvent(event("customer.subscription.deleted", sub));
    expect(h.ws.subscriptionStatus).toBe("canceled");
    expect(await canEditAds("w1")).toEqual({ allowed: false, reason: "none" });
  });
});
