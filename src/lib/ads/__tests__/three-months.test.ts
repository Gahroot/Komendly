// "The next 3 months for $397": who sees it, that one payment buys exactly one $591 credit however often Stripe repeats itself,
// that a cancel keeps the paid months, and that the guarantee gives the money back. Fake Stripe and DB (nothing is charged).
import { beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({ txns: [] as Array<{ amount: number; metadata: Record<string, string> }>, drafts: 0, update: vi.fn(), session: {} as unknown }));
const db = vi.hoisted(() => ({ adsFeatureFlag: { findUnique: vi.fn() }, adsEvent: { findFirst: vi.fn() }, creditLedger: { findFirst: vi.fn(), findUnique: vi.fn() } }));
const m = vi.hoisted(() => ({ credit: vi.fn(), refund: vi.fn(), shopify: null as unknown }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/shopify/billing-mode", () => ({ shopifyBillingFor: async () => m.shopify }));
vi.mock("../credits", () => ({ applyCreditMutation: m.credit }));
vi.mock("../billing-admin", () => ({ issueAdsRefund: m.refund }));
vi.mock("../billing-stripe", () => ({ getAdsStripe: () => ({
  customers: {
    retrieve: async () => ({ balance: st.txns.reduce((a, t) => a + t.amount, 0) }),
    listBalanceTransactions: async () => ({ data: st.txns }),
    createBalanceTransaction: async (_c: string, t: (typeof st.txns)[number]) => { st.txns.push(t); },
  },
  invoices: { list: async () => ({ data: Array(st.drafts).fill({}) }) },
  subscriptions: { update: st.update },
  checkout: { sessions: { retrieve: async () => st.session } },
}) }));

import { addBillingMonths, continueHref, nextPath, THREE_MONTHS_COPY, THREE_MONTHS_TERMS, viaThreeMonths } from "../three-months";
import { grantThreeMonths, keepPaidMonths, refundThreeMonths, reverseThreeMonths, threeMonthsOpen } from "../three-months-server";

const NOW = new Date("2026-12-29T15:00:00Z");
const D = (y: number, mo: number, d: number) => Date.UTC(y, mo - 1, d, 15) / 1000;
const ws = { id: "w1", ownerId: "u1", adsPlan: "ad_department", subscriptionStatus: "active", stripeSubscriptionId: "sub_1", stripeCustomerId: "cus_1", suspendedAt: null } as never as Parameters<typeof threeMonthsOpen>[0];
const session = { id: "cs_live_a", customer: "cus_1" } as never as Parameters<typeof grantThreeMonths>[1];
const paid = (over: object = {}, hours = 1) => db.adsEvent.findFirst.mockResolvedValue({ createdAt: new Date(NOW.getTime() - hours * 3_600_000), props: { offer: "launch_department", amountCents: 9700, ...over } });

beforeEach(() => {
  vi.resetAllMocks();
  Object.assign(st, { txns: [], drafts: 0 }); m.shopify = null;
  db.adsFeatureFlag.findUnique.mockResolvedValue(null);
  db.creditLedger.findFirst.mockResolvedValue(null);
  db.creditLedger.findUnique.mockResolvedValue(null);
  m.refund.mockResolvedValue({ ok: true });
  paid();
});

describe("who can buy it", () => {
  it("someone who just paid the $97", async () => expect(await threeMonthsOpen(ws, NOW)).toBe(true));
  it("not after 24 hours, without the first-month offer, before paying, twice, on Shopify billing or when switched off", async () => {
    paid({}, 25); expect(await threeMonthsOpen(ws, NOW)).toBe(false);
    paid({ offer: undefined }); expect(await threeMonthsOpen(ws, NOW)).toBe(false);
    paid({ amountCents: 0 }); expect(await threeMonthsOpen(ws, NOW)).toBe(false);
    db.adsEvent.findFirst.mockResolvedValue(null); expect(await threeMonthsOpen(ws, NOW)).toBe(false);
    paid(); expect(await threeMonthsOpen({ ...ws, subscriptionStatus: "trialing" }, NOW)).toBe(false);
    m.shopify = {}; expect(await threeMonthsOpen(ws, NOW)).toBe(false); m.shopify = null;
    db.creditLedger.findFirst.mockResolvedValue({ id: "x" }); expect(await threeMonthsOpen(ws, NOW)).toBe(false); db.creditLedger.findFirst.mockResolvedValue(null);
    db.adsFeatureFlag.findUnique.mockResolvedValue({ enabled: false }); expect(await threeMonthsOpen(ws, NOW)).toBe(false);
  });
});

describe("the credit", () => {
  it("one payment = $591 once, even when the record after it failed and Stripe retries", async () => {
    m.credit.mockRejectedValueOnce(new Error("db down"));
    await expect(grantThreeMonths(ws, session)).rejects.toThrow("db down");
    await grantThreeMonths(ws, session);
    expect(st.txns.map((t) => t.amount)).toEqual([-59100]);
    db.creditLedger.findUnique.mockResolvedValue({ id: "l1" });
    await grantThreeMonths(ws, session);
    expect(st.txns).toHaveLength(1);
    expect(m.credit).toHaveBeenLastCalledWith(expect.objectContaining({ delta: 0, stripeRef: "checkout:cs_live_a" }));
  });
  it("a refund takes back only what is left, once", async () => {
    await grantThreeMonths(ws, session);
    st.txns.push({ amount: 19700, metadata: {} }); // one renewal already used
    await reverseThreeMonths("cus_1", "cs_live_a");
    await reverseThreeMonths("cus_1", "cs_live_a");
    expect(st.txns.reduce((a, t) => a + t.amount, 0)).toBe(0);
    expect(st.txns).toHaveLength(3);
  });
});

describe("a cancel keeps the paid months", () => {
  const sub = (over: object = {}) => ({ id: "sub_1", customer: "cus_1", status: "active", cancel_at_period_end: true, cancel_at: null, billing_cycle_anchor: D(2026, 1, 31), items: { data: [{ current_period_end: D(2026, 2, 28) }] }, ...over }) as never as Parameters<typeof keepPaidMonths>[1];
  beforeEach(() => { st.txns = [{ amount: -59100, metadata: {} }]; db.creditLedger.findFirst.mockResolvedValue({ stripeRef: "checkout:cs_live_a" }); });
  it("moves the end to when the 3 months run out", async () => {
    await keepPaidMonths(ws, sub());
    expect(st.update).toHaveBeenCalledWith("sub_1", { cancel_at: D(2026, 5, 31), proration_behavior: "none" });
  });
  it("doesn't count a month whose bill is waiting to go out (that would charge the card at the end)", async () => {
    st.drafts = 1;
    await keepPaidMonths(ws, sub({ items: { data: [{ current_period_end: D(2026, 3, 31) }] } }));
    expect(st.update.mock.calls[0]![1].cancel_at).toBe(D(2026, 5, 31));
  });
  it("leaves everyone else, its own update and a used-up credit alone", async () => {
    await keepPaidMonths(ws, sub({ cancel_at_period_end: false }));
    await keepPaidMonths(ws, sub({ cancel_at_period_end: false, cancel_at: D(2026, 5, 31) }));
    st.txns = []; await keepPaidMonths(ws, sub());
    st.txns = [{ amount: -59100, metadata: {} }]; db.creditLedger.findFirst.mockResolvedValue(null); await keepPaidMonths(ws, sub());
    expect(st.update).not.toHaveBeenCalled();
  });
});

describe("the 30-day guarantee gives it back too", () => {
  it("refunds the whole payment and removes the credit", async () => {
    await grantThreeMonths(ws, session);
    db.creditLedger.findFirst.mockResolvedValue({ stripeRef: "checkout:cs_live_a" });
    st.session = { payment_intent: { latest_charge: { id: "ch_1", paid: true, refunded: false, amount: 39700, amount_refunded: 0 } } };
    expect(await refundThreeMonths(ws, "u1")).toBe(39700);
    expect(m.refund).toHaveBeenCalledWith(expect.objectContaining({ chargeId: "ch_1", amountCents: 39700 }));
    expect(st.txns.reduce((a, t) => a + t.amount, 0)).toBe(0);
  });
  it("nothing bought = nothing refunded", async () => { expect(await refundThreeMonths(ws, "u1")).toBe(0); expect(m.refund).not.toHaveBeenCalled(); });
});

describe("links and words", () => {
  it("offer first, then the page they were going to with the payment intact", () => {
    const u = new URL(viaThreeMonths("https://x.co/ads/start?url=https%3A%2F%2Fa.com%2F&goal=leads&checkout=success&session_id={CHECKOUT_SESSION_ID}", "https://x.co").replace("{CHECKOUT_SESSION_ID}", "cs_live_a"));
    expect(u.pathname).toBe("/ads/next-3");
    expect(continueHref(nextPath(u.searchParams.get("next")), u.searchParams.get("session_id"))).toBe("/ads/start?url=https%3A%2F%2Fa.com%2F&goal=leads&checkout=success&session_id=cs_live_a");
  });
  it.each(["https://evil.co", "//evil.co", "/ads//evil.co", "/\\evil.co", "/login", null])("never sends anyone to %s", (v) => expect(nextPath(v)).toBe("/ads/billing?checkout=success"));
  it("same billing day as Stripe", () => { expect(addBillingMonths(D(2026, 12, 29), 3, D(2026, 11, 29))).toBe(D(2027, 3, 29)); });
  it("says the real numbers and promises nothing", () => {
    const all = JSON.stringify(THREE_MONTHS_COPY) + THREE_MONTHS_TERMS;
    for (const t of ["$397", "$591", "$194", "$197 a month", "$97"]) expect(all).toContain(t);
    expect(all).not.toMatch(/unlimited|one click|leads|sales|results/i);
    expect(THREE_MONTHS_TERMS.length).toBeLessThan(1200);
  });
});
