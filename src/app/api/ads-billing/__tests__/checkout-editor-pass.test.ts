// The one-time Ad editor pass through POST /api/ads-billing/checkout: never sold without its Stripe price id, refused (409)
// when the workspace can already edit, product=ads metadata, and it returns to the ad being edited. Mocked Stripe + DB.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  ad: { findFirst: vi.fn() },
  adRun: { findFirst: vi.fn() },
  adsEvent: { findFirst: vi.fn() },
  adsWorkspace: { count: vi.fn(), update: vi.fn(), findUnique: vi.fn() },
  creditLedger: { findFirst: vi.fn(), findMany: vi.fn() },
}));
const stripe = vi.hoisted(() => ({ checkout: { sessions: { create: vi.fn() } }, customers: { create: vi.fn() } }));
const ws = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/ads/billing-stripe", () => ({ getAdsStripe: () => stripe, appUrl: () => "https://www.komendly.com" }));
vi.mock("@/lib/ads/workspace", () => ({
  requireUser: async () => ({ id: "u1", email: "a@b.co" }),
  getOrCreateWorkspace: async () => ws.current,
  adsErrorResponse: (e: unknown) => new Response(String((e as Error)?.stack), { status: 500 }),
}));
vi.mock("@/lib/ads/events", () => ({ trackAdsEvent: vi.fn() }));
vi.mock("@/lib/offer-intel/server", () => ({ recordOfferConversions: vi.fn(), VISITOR_COOKIE: "v" }));
vi.mock("@/lib/ads/trade-server", () => ({ workspaceTrade: async () => null }));
vi.mock("@/lib/ads/referrals", () => ({ referralSummary: async () => ({ freeMonth: "none" }) }));

import { POST } from "@/app/api/ads-billing/checkout/route";
import { EDIT_PASS_NOTE } from "@/lib/ads/edit-contract";

const post = (body: unknown) => POST(new NextRequest("http://x/api/ads-billing/checkout", { method: "POST", body: JSON.stringify(body) }));
const free = { adsPlan: "trial", subscriptionStatus: "none", suspendedAt: null, unlimitedUntil: null };
const buy = { kind: "topup", key: "editor_pass", placement: "editor_paywall" };
const sessionArgs = () => stripe.checkout.sessions.create.mock.calls[0]![0];

beforeEach(() => {
  vi.clearAllMocks();
  process.env.STRIPE_ADS_EDITOR_PASS_PRICE_ID = "price_editpass";
  ws.current = { id: "w1", name: "W", stripeCustomerId: "cus_1", stripeSubscriptionId: null, subscriptionStatus: "none", adsPlan: "trial", suspendedAt: null };
  db.adsWorkspace.findUnique.mockResolvedValue({ ...free });
  db.creditLedger.findMany.mockResolvedValue([]);
  db.ad.findFirst.mockResolvedValue({ id: "ad_1", runId: "run_1" });
  stripe.checkout.sessions.create.mockResolvedValue({ id: "cs_1", url: "https://checkout.stripe.test/x" });
});

describe("editor pass checkout", () => {
  it("price id missing: 400 unknown_price, nothing created in Stripe", async () => {
    delete process.env.STRIPE_ADS_EDITOR_PASS_PRICE_ID;
    const res = await post(buy);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("unknown_price");
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    expect(stripe.customers.create).not.toHaveBeenCalled();
    process.env.STRIPE_ADS_EDITOR_PASS_PRICE_ID = "";
    expect((await post(buy)).status).toBe(400); // an empty value is "not set" too
  });

  it("a workspace that can't edit gets a one-time payment session tagged product=ads / topup=editor_pass, no coupon", async () => {
    const res = await post(buy);
    expect(res.status).toBe(200);
    const p = sessionArgs();
    expect(p.mode).toBe("payment");
    expect(p.line_items).toEqual([{ price: "price_editpass", quantity: 1 }]);
    expect(p.metadata).toMatchObject({ product: "ads", workspaceId: "w1", kind: "topup", topup: "editor_pass" });
    expect(p.payment_intent_data.metadata).toMatchObject({ product: "ads", workspaceId: "w1", kind: "topup", topup: "editor_pass" });
    expect(p.discounts).toBeUndefined();
    expect(p.metadata.promo).toBeUndefined();
  });

  it("returns to the run page of the ad being edited (only this workspace's ad); else to billing", async () => {
    await post({ ...buy, returnAdId: "ad_1" });
    expect(sessionArgs().success_url).toBe("https://www.komendly.com/ads/runs/run_1?checkout=success&bought=editor_pass&ad=ad_1&session_id={CHECKOUT_SESSION_ID}");
    expect(sessionArgs().cancel_url).toBe("https://www.komendly.com/ads/runs/run_1?checkout=canceled&ad=ad_1");
    expect(db.ad.findFirst.mock.calls[0]![0].where).toEqual({ id: "ad_1", workspaceId: "w1" });
    stripe.checkout.sessions.create.mockClear();
    db.ad.findFirst.mockResolvedValue(null); // someone else's ad
    await post({ ...buy, returnAdId: "ad_other" });
    expect(sessionArgs().success_url).toBe("https://www.komendly.com/ads/billing?checkout=success&bought=editor_pass&session_id={CHECKOUT_SESSION_ID}");
    expect(sessionArgs().cancel_url).toContain("/ads/billing?checkout=canceled");
  });

  it("409 already_can_edit with a live plan, and the plan is never charged the pass", async () => {
    db.adsWorkspace.findUnique.mockResolvedValue({ adsPlan: "ad_department", subscriptionStatus: "active", suspendedAt: null, unlimitedUntil: null });
    const res = await post(buy);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "already_can_edit", reason: "subscription" });
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("409 already_can_edit while a pass is still running (no stacking, no double payment)", async () => {
    db.creditLedger.findMany.mockResolvedValue([{ note: EDIT_PASS_NOTE, createdAt: new Date(Date.now() - 5 * 86_400_000) }]);
    const res = await post(buy);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "already_can_edit", reason: "pass" });
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("an expired pass can be bought again", async () => {
    db.creditLedger.findMany.mockResolvedValue([]); // the 30-day window query finds nothing
    expect((await post(buy)).status).toBe(200);
  });

  it("suspended workspaces are refused; Cyber Week can't be attached to it", async () => {
    ws.current = { ...ws.current, suspendedAt: new Date() };
    expect((await post(buy)).status).toBe(403);
    ws.current = { ...ws.current, suspendedAt: null };
    const res = await post({ ...buy, promo: "bfcm" });
    expect(res.status).toBe(400);
    expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
  });
});
