// Verifies server-side Ozzy testimonial plan checks for top-ups (/api/stripe/credits) and fail-soft DB error handling.
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  workspaces: [] as Array<Record<string, unknown>>,
  purchases: [] as Array<Record<string, unknown>>,
  throwOnWs: false,
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    adsWorkspace: {
      findMany: async () => {
        if (db.throwOnWs) throw new Error("db error");
        return db.workspaces;
      },
    },
    creditPurchase: {
      findMany: async () => db.purchases,
    },
  },
}));

import { hasOzzyTestimonialPlan, loadTestimonialBillingContext } from "../testimonial-billing-server";

describe("testimonial-billing-server", () => {
  beforeEach(() => {
    db.workspaces = [];
    db.purchases = [];
    db.throwOnWs = false;
  });

  it("allows single-minute top-ups for active Scale and Agency subscribers", async () => {
    db.workspaces = [{ adsPlan: "agency", subscriptionStatus: "active", suspendedAt: null, currentPeriodEnd: null }];
    expect(await hasOzzyTestimonialPlan("u1")).toBe(true);

    db.workspaces = [{ adsPlan: "scale", subscriptionStatus: "trialing", suspendedAt: null, currentPeriodEnd: null }];
    expect(await hasOzzyTestimonialPlan("u1")).toBe(true);
  });

  it("refuses single-minute top-ups for Ad Department, Starter, past_due, canceled, or suspended workspaces", async () => {
    for (const ws of [
      { adsPlan: "ad_department", subscriptionStatus: "active", suspendedAt: null },
      { adsPlan: "starter", subscriptionStatus: "active", suspendedAt: null },
      { adsPlan: "agency", subscriptionStatus: "past_due", suspendedAt: null },
      { adsPlan: "agency", subscriptionStatus: "canceled", suspendedAt: null },
      { adsPlan: "agency", subscriptionStatus: "active", suspendedAt: new Date() },
    ]) {
      db.workspaces = [ws];
      expect(await hasOzzyTestimonialPlan("u1")).toBe(false);
    }
  });

  it("fails soft to empty billing context if Prisma throws", async () => {
    db.throwOnWs = true;
    expect(await loadTestimonialBillingContext("u1")).toEqual({
      ozzyPlan: null,
      testimonialPurchases: {
        totalCount: 0,
        oneTimeCount: 0,
        oneTimeMinutes: 0,
        planGrantCount: 0,
        planGrantMinutes: 0,
        hasLaunchKit: false,
        hasVideoPack: false,
      },
    });
  });
});
