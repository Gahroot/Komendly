// The 7-day free week: second ask only, once per workspace, capped, and the checkout says exactly what will be charged and when.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  adRun: { findMany: vi.fn(), findFirst: vi.fn() },
  adsEvent: { findFirst: vi.fn(), count: vi.fn(), create: vi.fn(), findMany: vi.fn() },
  adsFeatureFlag: { findUnique: vi.fn() },
  adsWorkspace: { update: vi.fn(), findUnique: vi.fn() },
  creditLedger: { findFirst: vi.fn() },
  user: { findUnique: vi.fn() },
}));
const stripe = vi.hoisted(() => ({ checkout: { sessions: { create: vi.fn() } }, subscriptions: { retrieve: vi.fn() } }));
const ws = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
const send = vi.hoisted(() => vi.fn());
const track = vi.hoisted(() => vi.fn());

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/ads/billing-stripe", () => ({ getAdsStripe: () => stripe, appUrl: () => "https://www.komendly.com" }));
vi.mock("@/lib/ads/workspace", () => ({
  requireUser: async () => ({ id: "u1", email: "a@b.co" }),
  getHomeWorkspace: async () => ws.current,
  adsErrorResponse: (e: unknown) => new Response(String((e as Error)?.stack), { status: 500 }),
}));
vi.mock("@/lib/ads/events", () => ({ trackAdsEvent: track }));
const credits = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ads/credits", () => ({ grantSubscriptionCredits: credits }));
vi.mock("@/lib/ads/payment-alert", () => ({ adsPaymentAlert: vi.fn() }));
vi.mock("@/lib/growth/winback", () => ({ recordPaymentFailed: vi.fn(), recordWinbackPayment: vi.fn() }));
vi.mock("@/lib/owner-growth/report-server", () => ({ queueRenewalReport: vi.fn(async () => undefined) }));
vi.mock("@/lib/ads/mailer", () => ({ sendAdsMail: send, appBaseUrl: () => "https://www.komendly.com" }));
vi.mock("@/lib/offer-intel/server", () => ({ recordOfferConversions: vi.fn(), VISITOR_COOKIE: "v" }));
vi.mock("@/lib/ads/trade-server", () => ({ workspaceTrade: async () => null }));
vi.mock("@/lib/ads/referrals", () => ({ FREE_MONTH_TRIAL_DAYS: 30, referralSummary: async () => ({ freeMonth: "none" }) }));
vi.mock("@/lib/shopify/billing-mode", () => ({ refuseIfShopifyBilled: async () => null }));
vi.mock("@/lib/bot-check/server", () => ({ botDetected: async () => false, BOT_BLOCKED_MESSAGE: "" }));

import { POST } from "@/app/api/ads-billing/checkout/route";
import { fulfilCheckoutSession, fulfilPaidInvoice } from "../billing-webhook";
import { statusAfterCheckout } from "../referral-billing";
import { WEEK_TRIAL_CAP, weekTrialReminderMail, weekTrialStartedMail, weekTrialTerms } from "../week-trial";
import { getWeekTrialState, recordWeekTrialStart, sendWeekTrialReminders } from "../week-trial-server";

const NOW = new Date("2026-12-26T17:00:00Z");
const DAY = 86_400_000;
const post = (body: unknown) => POST(new NextRequest("http://x/api/ads-billing/checkout", { method: "POST", body: JSON.stringify(body) }));
const TRIAL = { kind: "offer", key: "launch_department", weekTrial: true, placement: "post_download" };
const events = (rows: Record<string, unknown>) => db.adsEvent.findFirst.mockImplementation(async (q: { where: { name: string | { in: string[] } } }) => {
  const names = typeof q.where.name === "string" ? [q.where.name] : q.where.name.in;
  return names.map((n) => rows[n]).find(Boolean) ?? null;
});

afterEach(() => vi.useRealTimers());
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  process.env.STRIPE_ADS_AD_DEPARTMENT_PRICE_ID = "price_dept";
  process.env.STRIPE_ADS_LAUNCH_FIRST_MONTH_COUPON_ID = "coup_first";
  ws.current = { id: "w1", ownerId: "u1", name: "W", stripeCustomerId: "cus_1", stripeSubscriptionId: null, subscriptionStatus: "none", adsPlan: "trial", suspendedAt: null };
  db.adRun.findMany.mockResolvedValue([{ completedAt: new Date(NOW.getTime() - 3_600_000), ads: [] }]);
  db.adsEvent.count.mockResolvedValue(0);
  db.adsFeatureFlag.findUnique.mockResolvedValue(null);
  events({});
  stripe.checkout.sessions.create.mockResolvedValue({ id: "cs_1", url: "https://checkout.stripe.test/x" });
  db.user.findUnique.mockResolvedValue({ email: "a@b.co", name: "Ann" });
});

const state = () => getWeekTrialState(ws.current as { id: string; stripeSubscriptionId: null }, NOW);

describe("who may take it", () => {
  it("open while the $97 window is open; the ask only once they said no", async () => {
    expect(await state()).toEqual({ open: true, declined: false });
    events({ offer_dismissed: { id: "e" } });
    expect(await state()).toEqual({ open: true, declined: true });
  });
  it.each([
    ["had one already", () => events({ week_trial_started: { id: "e" } })],
    ["already paid once", () => events({ paid_converted: { id: "e" } })],
    ["the test is full", () => db.adsEvent.count.mockResolvedValue(WEEK_TRIAL_CAP)],
    ["switched off", () => db.adsFeatureFlag.findUnique.mockResolvedValue({ enabled: false })],
    ["the $97 window closed", () => db.adRun.findMany.mockResolvedValue([{ completedAt: new Date(NOW.getTime() - 5 * DAY), ads: [] }])],
    ["subscribed before", () => { ws.current.stripeSubscriptionId = "sub_1"; }],
  ])("closed when %s, and the server refuses the checkout", async (_n, arrange) => {
    arrange();
    expect((await state()).open).toBe(false);
    expect([409, 410]).toContain((await post(TRIAL)).status);
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
});

describe("the Stripe checkout", () => {
  it("7 free days, card required, the $97 coupon, and the full terms above the button", async () => {
    expect((await post(TRIAL)).status).toBe(200);
    const p = stripe.checkout.sessions.create.mock.calls[0]![0];
    expect(p).toMatchObject({ mode: "subscription", line_items: [{ price: "price_dept", quantity: 1 }], discounts: [{ coupon: "coup_first" }], payment_method_collection: "always", metadata: { product: "ads", offer: "launch_department", weekTrial: "1" } });
    expect(p.subscription_data).toMatchObject({ trial_period_days: 7, metadata: { product: "ads", weekTrial: "1" } });
    expect(p.custom_text.submit.message).toContain("$0 today. On Saturday, January 2 your card is charged $97 for your first month, then $197 every month until you cancel.");
    expect(p.custom_text.submit.message).not.toContain("$97 today");
    // Logged under its own kind, so the "$97 today" checkout-recovery emails never pick it up.
    expect(track.mock.calls.find((c) => c[0] === "checkout_started")![1].props.kind).toBe("week_trial");
  });
  it("the plain $97 checkout is unchanged: no trial days", async () => {
    expect((await post({ kind: "offer", key: "launch_department" })).status).toBe(200);
    const p = stripe.checkout.sessions.create.mock.calls[0]![0];
    expect(p.subscription_data.trial_period_days).toBeUndefined();
    expect(p.metadata.weekTrial).toBeUndefined();
    expect(p.custom_text.submit.message).toContain("$97 today, then $197/month");
  });
  it("a free week can't be put on another plan", async () => {
    expect((await post({ kind: "plan", key: "agency", weekTrial: true })).status).not.toBe(200);
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
});

describe("after checkout", () => {
  const session = { id: "cs_1", created: 0, subscription: "sub_1", metadata: { weekTrial: "1" } };
  it("trialing, not active; claimed once and the terms are emailed once", async () => {
    expect(statusAfterCheckout({ weekTrial: "1" })).toBe("trialing");
    db.adsEvent.create.mockResolvedValueOnce({}).mockRejectedValueOnce({ code: "P2002" });
    await recordWeekTrialStart({ id: "w1", ownerId: "u1" }, session);
    await recordWeekTrialStart({ id: "w1", ownerId: "u1" }, session);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].text).toContain("your card is charged $97");
  });
  it("reminds once before the charge, and never someone who cancelled", async () => {
    let remindedRows: Array<{ workspaceId: string }> = [];
    db.adsEvent.findMany.mockImplementation(async (q: { where: { name: string } }) =>
      q.where.name === "week_trial_reminded"
        ? remindedRows
        : [{ workspaceId: "w1", userId: "u1", props: { subscriptionId: "sub_1" } }],
    );
    stripe.subscriptions.retrieve.mockResolvedValue({ status: "trialing", trial_end: (NOW.getTime() + 2 * DAY) / 1000, cancel_at_period_end: true });
    expect(await sendWeekTrialReminders(NOW)).toEqual({ sent: 0, failed: 0 });
    stripe.subscriptions.retrieve.mockResolvedValue({ status: "trialing", trial_end: (NOW.getTime() + 2 * DAY) / 1000, cancel_at_period_end: false, cancel_at: null });
    expect(await sendWeekTrialReminders(NOW)).toEqual({ sent: 1, failed: 0 });
    expect(send.mock.calls[0]![0].subject).toBe("Your free week ends Monday, December 28");
    remindedRows = [{ workspaceId: "w1" }];
    expect((await sendWeekTrialReminders(NOW)).sent).toBe(0);
  });
  it("a failed reminder is not marked as sent (next hour tries again)", async () => {
    db.adsEvent.findMany.mockImplementation(async (q: { where: { name: string } }) =>
      q.where.name === "week_trial_reminded"
        ? []
        : [{ workspaceId: "w1", userId: "u1", props: { subscriptionId: "sub_1" } }],
    );
    stripe.subscriptions.retrieve.mockResolvedValue({ status: "trialing", trial_end: (NOW.getTime() + 2 * DAY) / 1000 });
    send.mockRejectedValue(new Error("smtp"));
    expect(await sendWeekTrialReminders(NOW)).toEqual({ sent: 0, failed: 1 });
    expect(track).not.toHaveBeenCalled();
  });
  it("the $0 checkout (Stripe calls it \"paid\") is not a sale and grants the small credit amount; the $97 on day 8 is the sale", async () => {
    db.adsWorkspace.findUnique.mockResolvedValue(ws.current);
    db.adsEvent.create.mockResolvedValue({});
    const metadata = { product: "ads", workspaceId: "w1", kind: "offer", plan: "ad_department", offer: "launch_department", weekTrial: "1" };
    await fulfilCheckoutSession({ ...session, mode: "subscription", payment_status: "paid", amount_total: 0, customer: "cus_1", livemode: true, currency: "usd", metadata } as never);
    expect(db.adsWorkspace.update.mock.calls.at(-1)![0].data).toMatchObject({ adsPlan: "ad_department", subscriptionStatus: "trialing" });
    const inv = (o: object) => ({ customer: "cus_1", currency: "usd", livemode: true, lines: { data: [{ amount: 9700, pricing: { price_details: { price: "price_dept" } } }] }, parent: { subscription_details: { metadata, subscription: "sub_1" } }, ...o }) as never;
    await fulfilPaidInvoice(inv({ id: "in_0", billing_reason: "subscription_create", amount_paid: 0 }));
    expect(credits).toHaveBeenLastCalledWith("w1", "in_0", 20);
    expect(track.mock.calls.map((c) => c[0])).not.toContain("purchased");
    expect(track.mock.calls.map((c) => c[0])).not.toContain("paid_converted");
    await fulfilPaidInvoice(inv({ id: "in_1", billing_reason: "subscription_cycle", amount_paid: 9700 }));
    expect(credits.mock.calls.at(-1)![2]).toBeGreaterThan(20);
    const names = track.mock.calls.map((c) => c[0]);
    expect(names).toContain("paid_converted");
    expect(track.mock.calls.find((c) => c[0] === "purchased")![1].props).toMatchObject({ amountCents: 9700, invoiceId: "in_1", key: "week_trial" });
  });
  it("copy never promises results", () => {
    const all = [weekTrialTerms(NOW), ...weekTrialStartedMail(NOW).paragraphs, ...weekTrialReminderMail(NOW).paragraphs].join(" ");
    expect(all).not.toMatch(/unlimited|guarantee|sales|leads|one click/i);
  });
});
