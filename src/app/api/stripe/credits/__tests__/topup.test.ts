// Verifies POST /api/stripe/credits single-minute top-up eligibility for Ozzy Scale/Agency vs non-subscribers.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: {
    id: "u1",
    email: "owner@acme.com",
    plan: "pending",
    subscriptionStatus: "incomplete",
    stripeCustomerId: "cus_1",
  },
  workspaces: [] as Array<Record<string, unknown>>,
  checkoutCalls: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/auth", () => ({
  getSessionToken: async () => "tok_1",
  validateSession: async () => ({ user: state.user }),
}));
vi.mock("@/lib/shopify/billing-mode", () => ({
  refuseIfShopifyBilled: async () => null,
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findUnique: async () => state.user, update: async () => state.user },
    adsWorkspace: { findMany: async () => state.workspaces },
    creditPurchase: { findMany: async () => [] },
  },
}));
vi.mock("stripe", () => {
  class StripeMock {
    customers = { create: async () => ({ id: "cus_new" }) };
    checkout = {
      sessions: {
        create: async (params: Record<string, unknown>) => {
          state.checkoutCalls.push(params);
          return { id: "cs_test_topup", url: "https://checkout.stripe.com/c/pay/cs_test_topup" };
        },
      },
    };
  }
  return { default: StripeMock };
});

import { NextRequest } from "next/server";
import { POST } from "../route";

function req(body: Record<string, unknown>) {
  return new NextRequest("https://komendly.com/api/stripe/credits", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://komendly.com", cookie: "session_token=tok_1" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/stripe/credits single-minute top-up eligibility", () => {
  beforeEach(() => {
    process.env.STRIPE_SECRET_KEY = "sk_test_123";
    state.user = {
      id: "u1",
      email: "owner@acme.com",
      plan: "pending",
      subscriptionStatus: "incomplete",
      stripeCustomerId: "cus_1",
    };
    state.workspaces = [];
    state.checkoutCalls = [];
  });

  it("allows single-minute top-ups for active Ozzy Agency and Scale subscribers", async () => {
    state.workspaces = [{ adsPlan: "agency", subscriptionStatus: "active", suspendedAt: null, currentPeriodEnd: null }];
    const res = await POST(req({ minutes: 2 }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toContain("cs_test_topup");
    expect(state.checkoutCalls.length).toBe(1);
  });

  it("rejects non-subscribers (including Ad Department without testimonial allowance) with 403", async () => {
    state.workspaces = [{ adsPlan: "ad_department", subscriptionStatus: "active", suspendedAt: null, currentPeriodEnd: null }];
    const res = await POST(req({ minutes: 2 }));
    expect(res.status).toBe(403);
    expect(state.checkoutCalls.length).toBe(0);
  });
});
