import type { ReferenceEntitlement } from "@prisma/client";
import { NextRequest } from "next/server";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/auth/reference-library/billing/checkout/route";
import { POST as portal } from "@/app/api/auth/reference-library/billing/portal/route";
import { POST as stripeWebhook } from "@/app/api/stripe/webhooks/route";
import { POST as adsWebhook } from "@/app/api/ads-billing/webhook/route";
import { GET as testimonialReturn } from "@/app/api/stripe/checkout/route";
import { referenceLibraryBillingOptions } from "../billing-checkout-server";
import { entitledWorkspace } from "../contracts";

const mocks = vi.hoisted(() => ({
  getCookieUser: vi.fn(), member: vi.fn(), find: vi.fn(), update: vi.fn(), create: vi.fn(),
  findReceipt: vi.fn(), insertReceipt: vi.fn(), transaction: vi.fn(),
  retrievePrice: vi.fn(), createCheckout: vi.fn(), retrieveCheckout: vi.fn(), retrieveSub: vi.fn(),
  retrievePortalConfig: vi.fn(), createPortal: vi.fn(), constructEvent: vi.fn(),
  adsDispatch: vi.fn(), recoverCheckout: vi.fn(), webhookFailure: vi.fn(),
  userUpdate: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({ prisma: {
  adsWorkspaceMember: { findFirst: mocks.member },
  referenceEntitlement: { findUnique: mocks.find, updateMany: mocks.update, createMany: mocks.create },
  referenceBillingEvent: { findUnique: mocks.findReceipt, createMany: mocks.insertReceipt },
  user: { update: mocks.userUpdate }, $transaction: mocks.transaction,
} }));
vi.mock("@/lib/auth", () => ({ getCookieUser: mocks.getCookieUser }));
vi.mock("@/lib/stripe", () => ({
  stripe: {
    prices: { retrieve: mocks.retrievePrice },
    checkout: { sessions: { create: mocks.createCheckout, retrieve: mocks.retrieveCheckout } },
    subscriptions: { retrieve: mocks.retrieveSub },
    billingPortal: { configurations: { retrieve: mocks.retrievePortalConfig }, sessions: { create: mocks.createPortal } },
    webhooks: { constructEvent: mocks.constructEvent },
  },
}));
vi.mock("@/lib/ads/billing-stripe", () => ({
  getAdsStripe: () => ({ webhooks: { constructEvent: mocks.constructEvent } }), isAdsStripeObject: () => false,
}));
vi.mock("@/lib/ads/billing-webhook", () => ({ handleAdsStripeEvent: mocks.adsDispatch }));
vi.mock("@/lib/ops/webhook-failure", () => ({ recordWebhookFailure: mocks.webhookFailure }));
vi.mock("@/lib/growth/checkout-recovery", () => ({}));
vi.mock("@/lib/growth/checkout-recovery-server", () => ({ recordCheckoutSession: mocks.recoverCheckout }));
vi.mock("@/lib/growth/winback", () => ({}));
vi.mock("@/lib/first-video-server", () => ({}));
vi.mock("@/lib/shopify/billing-mode", () => ({}));
vi.mock("@/lib/credit-fulfilment", () => ({}));
vi.mock("@/lib/ads/founder-alert", () => ({}));

const NOW = 1_900_000_000;
const END = NOW + 30_000;
const NEXT = END + 30_000;
const date = (seconds: number) => new Date(seconds * 1000);
const workspace = { id: "ws", ownerId: "owner", suspendedAt: null, adsPlan: "trial", subscriptionStatus: "none", currentPeriodEnd: null };
const metadata = { product: "reference_library", workspaceId: "ws", attemptId: "attempt", priceId: "price_library" };
const checkoutPath = "https://komendly.example/api/auth/reference-library/billing/checkout";
const checkoutId = "cs_test_library";
const checkoutUrl = "https://checkout.stripe.example/reference";
const portalUrl = "https://billing.stripe.example/reference";
const session = (changes: Record<string, unknown> = {}) => ({ id: checkoutId, metadata, mode: "subscription", status: "complete", payment_status: "paid", subscription: "sub_library", customer: "cus_library", ...changes });
const sub = (changes: Record<string, unknown> = {}, end = END, paidThrough = end, price = metadata.priceId) => ({
  id: "sub_library", customer: "cus_library", status: "active", metadata,
  items: { has_more: false, data: [{ id: "si_library", price: { id: price }, quantity: 1, current_period_end: end }] },
  latest_invoice: { status: "paid", amount_paid: 2400, lines: { data: [{
    parent: { subscription_item_details: { subscription_item: "si_library", proration: false } },
    pricing: { price_details: { price } }, amount: 2400, period: { end: paidThrough },
  }] } }, ...changes,
});
const claim = (changes: Partial<ReferenceEntitlement> = {}): ReferenceEntitlement => ({
  workspaceId: "ws", expiresAt: new Date(0), revokedAt: null, stripeAttemptId: "attempt", stripeAttemptAt: date(NOW), stripePriceId: metadata.priceId,
  stripeCheckoutId: checkoutId, stripeCustomerId: null, stripeSubscriptionId: null, stripeSubscriptionStatus: null, stripeVersion: 0, ...changes,
});
let row: ReferenceEntitlement | null;
let receipts: Set<string>;
const access = (at = NOW) => entitledWorkspace({ ...workspace, referenceEntitlement: row }, date(at));

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(date(NOW));
  vi.stubEnv("STRIPE_REFERENCE_LIBRARY_PRICE_ID", metadata.priceId);
  vi.stubEnv("STRIPE_REFERENCE_LIBRARY_PORTAL_CONFIGURATION_ID", "bpc_library");
  vi.stubEnv("STRIPE_SECRET_KEY", "mock_only");
  vi.stubEnv("STRIPE_WEBHOOK_SECRET", "mock_only");
  vi.stubEnv("STRIPE_ADS_WEBHOOK_SECRET", "mock_only");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://komendly.example");
  row = claim();
  receipts = new Set();
  mocks.getCookieUser.mockResolvedValue({ id: "owner" });
  mocks.member.mockResolvedValue({ role: "owner", workspace });
  mocks.find.mockImplementation(({ where }) => where.workspaceId === row?.workspaceId ? { ...row } : null);
  mocks.update.mockImplementation(({ where, data }) => {
    if (!row || row.workspaceId !== where.workspaceId || ("stripeVersion" in where && row.stripeVersion !== where.stripeVersion) ||
        ("stripeAttemptId" in where && row.stripeAttemptId !== where.stripeAttemptId) ||
        ("stripeCheckoutId" in where && row.stripeCheckoutId !== where.stripeCheckoutId) ||
        ("revokedAt" in where && row.revokedAt !== where.revokedAt) || (where.expiresAt && row.expiresAt > where.expiresAt.lte)) return { count: 0 };
    row = { ...row, ...data, stripeVersion: row.stripeVersion + data.stripeVersion.increment };
    return { count: 1 };
  });
  mocks.create.mockImplementation(({ data }) => {
    if (row) return { count: 0 };
    row = claim(data);
    return { count: 1 };
  });
  mocks.findReceipt.mockImplementation(({ where }) => receipts.has(where.id) ? { id: where.id } : null);
  const tx = { referenceEntitlement: { updateMany: mocks.update }, referenceBillingEvent: { createMany: mocks.insertReceipt } };
  mocks.insertReceipt.mockImplementation(({ data }) => {
    if (receipts.has(data.id)) return { count: 0 };
    receipts.add(data.id);
    return { count: 1 };
  });
  mocks.transaction.mockImplementation(async (operation) => {
    const savedReceipts = new Set(receipts);
    try { return await operation(tx); } catch (err) { receipts = savedReceipts; throw err; }
  });
  mocks.retrievePrice.mockResolvedValue({ id: metadata.priceId, active: true, type: "recurring", billing_scheme: "per_unit", recurring: { usage_type: "licensed" }, unit_amount: 2400, metadata });
  mocks.retrievePortalConfig.mockResolvedValue({ active: true, features: { subscription_cancel: { enabled: true, mode: "at_period_end" }, subscription_update: { enabled: false } } });
  mocks.createPortal.mockResolvedValue({ url: portalUrl });
  mocks.createCheckout.mockImplementation((params) => session({ metadata: params.metadata, status: "open", payment_status: "unpaid", url: checkoutUrl }));
  mocks.retrieveCheckout.mockResolvedValue(session());
  mocks.retrieveSub.mockResolvedValue(sub());
  mocks.constructEvent.mockImplementation((body, signature) => {
    if (signature !== "mock_signature") throw new Error("bad signature");
    return JSON.parse(body);
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

const event = (type: string, object: unknown, id = "evt_test") => ({ type, id, data: { object } });
const signed = (data: ReturnType<typeof event>, signature = "mock_signature") => new NextRequest("https://komendly.example/api/stripe/webhooks", {
  method: "POST", body: JSON.stringify(data), headers: { "stripe-signature": signature },
});
const checkoutReturn = (id = checkoutId) => new NextRequest(`${checkoutPath}?session_id=${id}`);
const invoice = (changes: Record<string, unknown> = {}) => ({ parent: { subscription_details: { metadata, subscription: "sub_library" } }, ...changes });

describe("Reference Library checkout and return routes (all services mocked)", () => {
  it("disables sales without opt-in and never trusts admin, member or a mismatched owner", async () => {
    vi.stubEnv("STRIPE_REFERENCE_LIBRARY_PRICE_ID", "");
    expect((await POST()).status).toBe(503);
    vi.stubEnv("STRIPE_REFERENCE_LIBRARY_PRICE_ID", metadata.priceId);
    for (const membership of [{ role: "admin", workspace }, { role: "member", workspace }, { role: "owner", workspace: { ...workspace, ownerId: "someone-else" } }]) {
      mocks.member.mockResolvedValue(membership);
      expect((await POST()).status).toBe(403);
      expect((await GET(checkoutReturn())).status).toBe(403);
      expect((await portal()).status).toBe(403);
    }
    mocks.getCookieUser.mockResolvedValue(null);
    expect((await POST()).status).toBe(401);
    expect(mocks.retrievePrice).not.toHaveBeenCalled();
    expect(mocks.createCheckout).not.toHaveBeenCalled();
    expect(mocks.retrieveCheckout).not.toHaveBeenCalled();
  });

  it("uses one durable checkout key under concurrent starts; Stripe displays the actual recurring Price and requires terms", async () => {
    row = null;
    const results = await Promise.all([POST(), POST()]);
    for (const result of results) expect(await result.json()).toEqual({ url: checkoutUrl });
    expect(mocks.createCheckout).toHaveBeenCalled();
    const [params] = mocks.createCheckout.mock.calls[0]!;
    expect(new Set(mocks.createCheckout.mock.calls.map(([, opts]) => opts.idempotencyKey))).toEqual(new Set([`reference-library-checkout:${params.metadata.attemptId}`]));
    expect(params).toMatchObject({ mode: "subscription", line_items: [{ price: metadata.priceId, quantity: 1 }],
      subscription_data: { metadata: params.metadata }, metadata: { product: "reference_library", workspaceId: "ws", priceId: metadata.priceId },
      consent_collection: { terms_of_service: "required" },
      success_url: "https://komendly.example/dashboard/references?session_id={CHECKOUT_SESSION_ID}",
      cancel_url: "https://komendly.example/dashboard/references?checkout=canceled",
    });
    expect(params.custom_text.terms_of_service_acceptance.message).toContain("https://komendly.example/terms");
    expect(params.custom_text.submit.message).toMatch(/renewal.*until canceled/);
    expect(params).not.toHaveProperty("customer");
    expect(params).not.toHaveProperty("allow_promotion_codes");
    expect(access()).toBe(null);
  });

  it("rejects a non-library Price and a portal that permits product changes", async () => {
    row = null;
    mocks.retrievePrice.mockResolvedValueOnce({ active: true, type: "recurring", metadata: { product: "ads" } });
    expect((await POST()).status).toBe(503);
    mocks.retrievePortalConfig.mockResolvedValueOnce({ active: true, features: { subscription_cancel: { enabled: true, mode: "at_period_end" }, subscription_update: { enabled: true } } });
    expect((await POST()).status).toBe(503);
    expect(mocks.createCheckout).not.toHaveBeenCalled();
    expect(row).toBeNull();
  });

  it("reuses an open session, rotates only after expiry, and ignores events from the replaced attempt", async () => {
    mocks.retrieveCheckout.mockResolvedValueOnce(session({ status: "open", url: checkoutUrl }));
    expect(await (await POST()).json()).toEqual({ url: checkoutUrl });
    expect(mocks.createCheckout).not.toHaveBeenCalled();
    mocks.retrieveCheckout.mockResolvedValueOnce(session({ status: "expired", subscription: null }));
    mocks.createCheckout.mockImplementationOnce((params) => session({ id: "cs_test_new", metadata: params.metadata, status: "open", url: checkoutUrl }));
    expect((await POST()).status).toBe(200);
    expect(row?.stripeCheckoutId).toBe("cs_test_new");
    expect(row?.stripeAttemptId).not.toBe(metadata.attemptId);
    expect((await stripeWebhook(signed(event("customer.subscription.deleted", sub({ status: "canceled" }))))).status).toBe(200);
    expect(row?.stripeSubscriptionStatus).toBeNull();
  });

  it("fails closed after the idempotency window, but a signed expiry can recover an unsaved Session ID", async () => {
    row = claim({ stripeCheckoutId: null, stripeAttemptAt: date(NOW - 86_400) });
    expect((await POST()).status).toBe(409);
    expect(mocks.createCheckout).not.toHaveBeenCalled();
    expect((await stripeWebhook(signed(event("checkout.session.expired", session({ status: "expired", subscription: null, customer: null }))))).status).toBe(200);
    expect(row.stripeCheckoutId).toBe(checkoutId);
  });

  it("rejects foreign or non-library sessions and handles a delayed payment without granting early", async () => {
    mocks.retrieveCheckout.mockResolvedValueOnce(session({ metadata: { ...metadata, workspaceId: "other" } }));
    expect((await GET(checkoutReturn())).status).toBe(404);
    expect((await GET(checkoutReturn("cs_test_foreign"))).status).toBe(404);
    mocks.retrieveCheckout.mockResolvedValueOnce(session({ payment_status: "unpaid" }));
    expect(await (await GET(checkoutReturn())).json()).toEqual({ status: "pending" });
    expect(access()).toBe(null);
    expect(mocks.retrieveSub).not.toHaveBeenCalled();
    expect(await (await GET(checkoutReturn())).json()).toEqual({ status: "active" });
    expect(access()).toBe("standalone");
    expect((await POST()).status).toBe(409);
    expect(mocks.createCheckout).not.toHaveBeenCalled();
    vi.stubEnv("STRIPE_REFERENCE_LIBRARY_PRICE_ID", ""); // Existing subscribers can still cancel after sales switch off.
    expect(await (await portal()).json()).toEqual({ url: portalUrl });
    expect(mocks.createPortal).toHaveBeenCalledWith({ customer: "cus_library", configuration: "bpc_library", return_url: "https://komendly.example/dashboard/references" });
  });

  it("does not sell duplicate access to a workspace already covered by a full plan or manual entitlement", async () => {
    mocks.member.mockResolvedValueOnce({ role: "owner", workspace: { ...workspace, adsPlan: "scale", subscriptionStatus: "active", currentPeriodEnd: date(END) } });
    expect((await POST()).status).toBe(409);
    row = claim({ stripeAttemptId: null, stripePriceId: null, stripeCheckoutId: null, expiresAt: date(END) });
    expect((await POST()).status).toBe(409);
    expect(mocks.createCheckout).not.toHaveBeenCalled();
  });
});

describe("Reference Library Stripe lifecycle (all services mocked)", () => {
  it("verifies the signature and isolates library objects from Ads, recovery and testimonial handlers", async () => {
    const data = event("checkout.session.expired", session({ status: "expired" }));
    const suppressed = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try { expect((await stripeWebhook(signed(data, "invalid"))).status).toBe(400); } finally { suppressed.mockRestore(); }
    expect(mocks.find).not.toHaveBeenCalled();
    expect(await (await stripeWebhook(signed(data))).json()).toMatchObject({ product: "reference_library" });
    expect(await (await adsWebhook(signed(event("invoice.payment_failed", invoice())))).json()).toMatchObject({ handled: false });
    expect((await testimonialReturn(checkoutReturn())).status).toBe(404);
    expect(mocks.recoverCheckout).not.toHaveBeenCalled();
    expect(mocks.adsDispatch).not.toHaveBeenCalled();
    expect(mocks.userUpdate).not.toHaveBeenCalled();
  });

  it("projects a paid invoice before checkout return, dedupes deliveries, and expires without an event", async () => {
    const data = event("invoice.paid", invoice());
    expect((await stripeWebhook(signed(data))).status).toBe(200);
    expect((await stripeWebhook(signed(data))).status).toBe(200);
    expect(mocks.retrieveSub).toHaveBeenCalledTimes(1);
    expect(receipts.has(data.id)).toBe(true);
    expect(access(END - 1)).toBe("standalone");
    expect(access(END)).toBe(null);
    expect(await (await GET(checkoutReturn())).json()).toEqual({ status: "active" });
    expect(row?.expiresAt).toEqual(date(END));
    expect(mocks.userUpdate).not.toHaveBeenCalled();
  });

  it("uses current Stripe state for old events and allows recovery without undoing an operator revocation", async () => {
    await stripeWebhook(signed(event("checkout.session.completed", session(), "evt_initial")));
    mocks.retrieveSub.mockResolvedValue(sub({ status: "past_due" }));
    await stripeWebhook(signed(event("invoice.payment_failed", invoice(), "evt_failed")));
    expect(access()).toBe(null);
    mocks.retrieveSub.mockResolvedValue(sub({}, NEXT));
    await stripeWebhook(signed(event("invoice.paid", invoice(), "evt_renew")));
    expect(row?.expiresAt).toEqual(date(NEXT));
    await stripeWebhook(signed(event("customer.subscription.updated", sub({ status: "past_due" }), "evt_old_failure")));
    expect(row?.expiresAt).toEqual(date(NEXT));
    row!.revokedAt = date(NOW);
    await stripeWebhook(signed(event("invoice.payment_succeeded", invoice(), "evt_post_revoke")));
    expect(row?.revokedAt).toEqual(date(NOW));
    expect(access()).toBe(null);
  });

  it("keeps a scheduled cancellation within the paid period, and treats deletion as terminal", async () => {
    mocks.retrieveSub.mockResolvedValue(sub({ cancel_at: END - 1, cancel_at_period_end: true }));
    await stripeWebhook(signed(event("customer.subscription.updated", sub(), "evt_cancel_scheduled")));
    expect(row?.expiresAt).toEqual(date(END - 1));
    expect(access()).toBe("standalone");
    await stripeWebhook(signed(event("customer.subscription.deleted", sub({ status: "canceled" }), "evt_deleted")));
    expect(access()).toBe(null);
    await stripeWebhook(signed(event("invoice.paid", invoice(), "evt_late")));
    expect(mocks.retrieveSub).toHaveBeenCalledTimes(1);
    expect(row?.stripeSubscriptionStatus).toBe("canceled");
    expect(await (await GET(checkoutReturn())).json()).toEqual({ status: "inactive" });
  });

  it("cannot unlock an unpaid new term using an older paid invoice, a trial, or another Price", async () => {
    mocks.retrieveSub.mockResolvedValueOnce(sub({}, NEXT, END));
    await stripeWebhook(signed(event("invoice.paid", invoice(), "evt_stale_invoice")));
    expect(row?.expiresAt).toEqual(date(END));
    for (const [id, snapshot] of [
      ["evt_trial", sub({ status: "trialing" })],
      ["evt_pause", sub({ pause_collection: { behavior: "void" } })],
      ["evt_other_price", sub({}, NEXT, NEXT, "price_ads")],
    ]) {
      mocks.retrieveSub.mockResolvedValueOnce(snapshot);
      await stripeWebhook(signed(event("customer.subscription.updated", snapshot, String(id))));
      expect(access()).toBe(null);
    }
  });

  it("rolls the event receipt back on a CAS conflict and refetches the authoritative subscription", async () => {
    mocks.update.mockResolvedValueOnce({ count: 0 });
    mocks.retrieveSub.mockResolvedValueOnce(sub()).mockResolvedValueOnce(sub({ status: "paused" }));
    expect((await stripeWebhook(signed(event("invoice.paid", invoice(), "evt_race")))).status).toBe(200);
    expect(mocks.retrieveSub).toHaveBeenCalledTimes(2);
    expect(mocks.insertReceipt).toHaveBeenCalledTimes(2);
    expect(receipts.has("evt_race")).toBe(true);
    expect(row?.stripeSubscriptionStatus).toBe("paused");
    expect(access()).toBe(null);
  });
});

it("keeps an owner's existing portal visible with new checkout turned off", async () => {
  vi.stubEnv("STRIPE_REFERENCE_LIBRARY_PRICE_ID", "");
  mocks.find.mockResolvedValue({ stripeCustomerId: "cus_existing", stripeSubscriptionId: "sub_existing", stripeSubscriptionStatus: "past_due" });
  await expect(referenceLibraryBillingOptions()).resolves.toEqual({ canCheckout: false, canManage: true });
  mocks.member.mockResolvedValue({ workspace, role: "member" });
  await expect(referenceLibraryBillingOptions()).resolves.toEqual({ canCheckout: false, canManage: false });
});
