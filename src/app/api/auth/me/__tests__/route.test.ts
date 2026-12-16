// Verifies GET /api/auth/me enriches the returned user with active Ozzy plan info and CreditPurchase breakdown while never exposing passwordHash.
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  token: "tok_123" as string | null,
  user: {
    id: "u_agency",
    email: "owner@acme.com",
    name: "Acme Owner",
    passwordHash: "secret_salt:secret_hash",
    plan: "pending",
    subscriptionStatus: "incomplete",
    minutesUsed: 1,
    minutesLimit: 3,
    bonusMinutes: 3,
    isAdmin: false,
    createdAt: new Date("2026-12-01T00:00:00Z"),
  },
  workspaces: [
    {
      adsPlan: "agency",
      subscriptionStatus: "active",
      suspendedAt: null,
      currentPeriodEnd: new Date("2027-01-01T00:00:00Z"),
    },
  ] as Array<Record<string, unknown>>,
  purchases: [
    { stripePaymentId: "plan_testimonials:in_1", minutes: 3, amountPaid: 0 },
  ] as Array<{ stripePaymentId: string; minutes: number; amountPaid: number }>,
}));

vi.mock("@/lib/auth", () => ({
  getSessionToken: async () => state.token,
  validateSession: async (tok: string) => (tok ? { user: state.user } : null),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    adsWorkspace: { findMany: async () => state.workspaces },
    creditPurchase: { findMany: async () => state.purchases },
  },
}));

import { GET } from "../route";

describe("GET /api/auth/me", () => {
  beforeEach(() => {
    state.token = "tok_123";
    state.workspaces = [
      {
        adsPlan: "agency",
        subscriptionStatus: "active",
        suspendedAt: null,
        currentPeriodEnd: new Date("2027-01-01T00:00:00Z"),
      },
    ];
    state.purchases = [{ stripePaymentId: "plan_testimonials:in_1", minutes: 3, amountPaid: 0 }];
  });

  it("returns 401 when unauthenticated", async () => {
    state.token = null;
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it("attaches ozzyPlan and testimonialPurchases while stripping passwordHash", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.user.passwordHash).toBeUndefined();
    expect(body.user.ozzyPlan).toEqual({
      key: "agency",
      name: "Agency",
      active: true,
      subscriptionStatus: "active",
      testimonialsPerMonth: 3,
      currentPeriodEnd: "2027-01-01T00:00:00.000Z",
    });
    expect(body.user.testimonialPurchases).toEqual({
      totalCount: 1,
      oneTimeCount: 0,
      oneTimeMinutes: 0,
      planGrantCount: 1,
      planGrantMinutes: 3,
      hasLaunchKit: false,
      hasVideoPack: false,
    });
  });

  it("identifies a 5-video pack buyer cleanly without attributing Launch Kit", async () => {
    state.workspaces = [];
    state.purchases = [{ stripePaymentId: "pi_pack_1", minutes: 5, amountPaid: 14700 }];
    const res = await GET();
    const body = await res.json();
    expect(body.user.ozzyPlan).toBeNull();
    expect(body.user.testimonialPurchases).toMatchObject({
      oneTimeCount: 1,
      oneTimeMinutes: 5,
      hasLaunchKit: false,
      hasVideoPack: true,
    });
  });
});
