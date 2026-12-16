// End-to-end SSR test for /ads/billing Cancel-Save visibility on annual, monthly, and already-ending subscriptions.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  ws: {
    id: "w1",
    ownerId: "u1",
    adsPlan: "ad_department",
    subscriptionStatus: "active",
    stripeCustomerId: "cus_1",
    stripeSubscriptionId: "sub_1",
    currentPeriodEnd: new Date("2027-06-01T00:00:00Z"),
    canceledAt: null,
    trialUsedAt: null,
    creditBalance: 600,
    studioFreeVideos: 0,
    suspendedAt: null,
  },
  sub: {
    cancel_at_period_end: false,
    cancel_at: null as number | null,
    items: { data: [{ current_period_end: 1_800_000_000, price: { recurring: { interval: "year" as "month" | "year" } } }] },
  },
}));

vi.mock("@/lib/auth", () => ({
  getCurrentUser: async () => ({ id: "u1", email: "owner@acme.com", name: "Owner" }),
}));
vi.mock("@/lib/ads/workspace", () => ({
  requireUser: async () => ({ id: "u1", email: "owner@acme.com", name: "Owner" }),
  getOrCreateWorkspace: async () => state.ws,
  isPaidWorkspace: (w: { adsPlan: string; subscriptionStatus: string }) => w.adsPlan !== "trial" && w.subscriptionStatus === "active",
}));
vi.mock("@/lib/ads/billing-stripe", () => ({
  getAdsStripe: () => ({ subscriptions: { retrieve: async () => state.sub } }),
  isBillingConfigured: () => true,
}));
vi.mock("@/lib/ads/plan-checkout", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ads/plan-checkout")>()),
  launchOffersFor: async () => [],
}));
vi.mock("@/lib/ads/billing-refund", () => ({ selfRefundStatus: async () => null }));
vi.mock("@/lib/shopify/billing-mode", () => ({
  shopifyBillingFor: async () => null,
  shopifyAdminAppUrl: () => "https://admin.shopify.com",
}));
vi.mock("@/lib/prisma", () => ({
  prisma: new Proxy(
    {
      adsCreditLedger: { findMany: async () => [] },
      adsEvent: { findMany: async () => [], findFirst: async () => null },
    } as Record<string, unknown>,
    {
      get(target, prop: string) {
        if (prop in target) return target[prop];
        return {
          findMany: async () => [],
          findFirst: async () => null,
          findUnique: async () => null,
          count: async () => 0,
        };
      },
    },
  ),
}));
vi.mock("@/components/ads/ads-account-menu", () => ({ AdsAccountMenu: () => null }));
vi.mock("@/components/pricing/pricing-beacon", () => ({ PricingBeacon: () => null }));
vi.mock("@/components/ads/credits-badge", () => ({ CreditsBadge: () => null }));

import AdsBillingPage from "../page";

async function renderPage(): Promise<string> {
  return renderToStaticMarkup(await AdsBillingPage({ searchParams: Promise.resolve({}) }));
}

describe("/ads/billing Cancel-Save SSR visibility", () => {
  beforeEach(() => {
    state.ws.adsPlan = "ad_department";
    state.ws.subscriptionStatus = "active";
    state.sub = {
      cancel_at_period_end: false,
      cancel_at: null,
      items: { data: [{ current_period_end: 1_800_000_000, price: { recurring: { interval: "year" } } }] },
    };
  });

  it("never renders 'Thinking of cancelling?' for annual Ad Department or Agency subscribers", async () => {
    expect(await renderPage()).not.toContain("Thinking of cancelling?");
    state.ws.adsPlan = "agency";
    expect(await renderPage()).not.toContain("Thinking of cancelling?");
  });

  it("renders 'Thinking of cancelling?' for active monthly Ad Department and Agency subscribers", async () => {
    state.sub.items.data[0]!.price.recurring.interval = "month";
    expect(await renderPage()).toContain("Thinking of cancelling?");
    state.ws.adsPlan = "agency";
    expect(await renderPage()).toContain("Thinking of cancelling?");
  });

  it("hides 'Thinking of cancelling?' once cancel_at_period_end is already scheduled", async () => {
    state.sub.items.data[0]!.price.recurring.interval = "month";
    state.sub.cancel_at_period_end = true;
    const html = await renderPage();
    expect(html).not.toContain("Thinking of cancelling?");
    expect(html).toContain("Changed your mind?");
  });
});
