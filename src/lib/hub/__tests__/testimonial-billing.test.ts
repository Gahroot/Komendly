// Covers Agency/Scale testimonial entitlements vs one-time pack buyers (Launch Kit, 5-video pack) across /api/auth/me, billing, and settings.
import { describe, expect, it } from "vitest";
import {
  classifyCreditPurchases,
  hasActiveOzzyTestimonials,
  ozzyPlanFromWorkspace,
  pickBestOzzyWorkspace,
  testimonialPlanDisplayName,
  testimonialPurchaseCountForOffer,
  testimonialSettingsView,
  testimonialUsageSummary,
} from "../testimonial-billing";
import { PLAN_TESTIMONIALS_PREFIX } from "../plan-testimonials";

describe("classifyCreditPurchases", () => {
  it("separates plan_testimonials:* monthly grants from one-time pack purchases", () => {
    const out = classifyCreditPurchases([
      { stripePaymentId: `${PLAN_TESTIMONIALS_PREFIX}in_1`, minutes: 3, amountPaid: 0 },
    ]);
    expect(out).toEqual({
      totalCount: 1,
      oneTimeCount: 0,
      oneTimeMinutes: 0,
      planGrantCount: 1,
      planGrantMinutes: 3,
      hasLaunchKit: false,
      hasVideoPack: false,
    });
  });

  it("distinguishes $9 Launch Kit from $147 5-video pack and $39 top-ups", () => {
    const kit = classifyCreditPurchases([{ stripePaymentId: "pi_kit", minutes: 3, amountPaid: 900 }]);
    expect(kit.hasLaunchKit).toBe(true);
    expect(kit.hasVideoPack).toBe(false);

    const pack = classifyCreditPurchases([{ stripePaymentId: "pi_pack", minutes: 5, amountPaid: 14700 }]);
    expect(pack.hasLaunchKit).toBe(false);
    expect(pack.hasVideoPack).toBe(true);

    const discountedPack = classifyCreditPurchases([{ stripePaymentId: "pi_pack_disc", minutes: 5, amountPaid: 9900 }]);
    expect(discountedPack.hasVideoPack).toBe(true);

    // 5 single top-up videos cost $39 * 5 = $195 (> $147 pack price) and 3 top-up videos cost >= $57 (> $50).
    const topups = classifyCreditPurchases([
      { stripePaymentId: "pi_top3", minutes: 3, amountPaid: 11700 },
      { stripePaymentId: "pi_top5", minutes: 5, amountPaid: 19500 },
    ]);
    expect(topups.hasLaunchKit).toBe(false);
    expect(topups.hasVideoPack).toBe(false);
    expect(topups.oneTimeCount).toBe(2);
    expect(topups.oneTimeMinutes).toBe(8);
  });
});

describe("ozzyPlanFromWorkspace & pickBestOzzyWorkspace", () => {
  it("extracts Scale/Agency testimonial monthly allowances and prefers active testimonial workspaces", () => {
    const best = pickBestOzzyWorkspace([
      { adsPlan: "trial", subscriptionStatus: "none", suspendedAt: null, currentPeriodEnd: null },
      { adsPlan: "starter", subscriptionStatus: "active", suspendedAt: null, currentPeriodEnd: new Date("2027-01-01T00:00:00Z") },
      { adsPlan: "agency", subscriptionStatus: "active", suspendedAt: null, currentPeriodEnd: new Date("2027-01-15T00:00:00Z") },
    ]);
    const plan = ozzyPlanFromWorkspace(best);
    expect(plan).toEqual({
      key: "agency",
      name: "Agency",
      active: true,
      subscriptionStatus: "active",
      testimonialsPerMonth: 3,
      currentPeriodEnd: "2027-01-15T00:00:00.000Z",
    });
    expect(hasActiveOzzyTestimonials({ ozzyPlan: plan })).toBe(true);
  });

  it("ignores trial workspaces and excludes Ad Department from monthly testimonial entitlement", () => {
    expect(ozzyPlanFromWorkspace({ adsPlan: "trial", subscriptionStatus: "none", suspendedAt: null })).toBeNull();
    const dept = ozzyPlanFromWorkspace({ adsPlan: "ad_department", subscriptionStatus: "active", suspendedAt: null });
    expect(dept?.testimonialsPerMonth).toBe(0);
    expect(hasActiveOzzyTestimonials({ ozzyPlan: dept })).toBe(false);
  });
});

describe("testimonialPlanDisplayName & testimonialUsageSummary", () => {
  it("never labels an Ozzy Agency subscriber or 5-video pack buyer as Launch Kit", () => {
    const agencyUser = {
      plan: "pending",
      subscriptionStatus: "incomplete",
      minutesUsed: 1,
      minutesLimit: 3,
      bonusMinutes: 3,
      ozzyPlan: { key: "agency", name: "Agency", active: true, subscriptionStatus: "active", testimonialsPerMonth: 3, currentPeriodEnd: null },
      testimonialPurchases: classifyCreditPurchases([{ stripePaymentId: `${PLAN_TESTIMONIALS_PREFIX}in_1`, minutes: 3, amountPaid: 0 }]),
    };
    expect(testimonialPlanDisplayName(agencyUser)).toBe("Ozzy Agency");
    expect(testimonialUsageSummary(agencyUser)).toBe("1 of 3 used · 3/mo included with Ozzy Agency (monthly videos don't roll over)");
    expect(testimonialPurchaseCountForOffer(agencyUser)).toBe(1);

    const fivePackUser = {
      plan: "pending",
      subscriptionStatus: "incomplete",
      minutesUsed: 0,
      minutesLimit: 5,
      bonusMinutes: 5,
      ozzyPlan: null,
      testimonialPurchases: classifyCreditPurchases([{ stripePaymentId: "pi_pack", minutes: 5, amountPaid: 14700 }]),
    };
    expect(testimonialPlanDisplayName(fivePackUser)).toBe("5-video pack (one-time)");
    expect(testimonialUsageSummary(fivePackUser)).toBe("0 of 5 used · 5 extra from packs (never expire)");
  });

  it("reports Ozzy Agency on settings instead of Launch Kit / One-time purchase", () => {
    const settings = testimonialSettingsView(
      {
        plan: "pending",
        subscriptionStatus: "incomplete",
        bonusMinutes: 3,
        ozzyPlan: { key: "agency", name: "Agency", active: true, subscriptionStatus: "active", testimonialsPerMonth: 3, currentPeriodEnd: null },
        testimonialPurchases: classifyCreditPurchases([{ stripePaymentId: `${PLAN_TESTIMONIALS_PREFIX}in_1`, minutes: 3, amountPaid: 0 }]),
      },
      { isPaid: true, plan: "agency", status: "active" },
    );
    expect(settings).toEqual({
      show: true,
      planLabel: "Ozzy Agency (3/mo)",
      statusLabel: "Active",
      active: true,
      legacyTestimonialPlan: false,
    });
  });
});
