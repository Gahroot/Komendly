// Verifies OutOfMinutes, LaunchUpsell, and offerLikelyEligible behave accurately for Ozzy Scale/Agency subscribers.
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ads/events", () => ({ track: () => {}, trackOnce: () => {} }));
vi.mock("@/components/testimonials/create/first-video-offer-card", () => ({
  FirstVideoOfferCard: ({ ctaLabel }: { ctaLabel?: string }) => h("div", { "data-testid": "first-video-card" }, ctaLabel ?? "Launch Kit"),
}));

import { LaunchUpsell, OutOfMinutes, offerLikelyEligible } from "@/components/testimonials/create/offer-gate";

const agencyUser = {
  id: "u_ag",
  email: "owner@acme.com",
  plan: "pending",
  subscriptionStatus: "incomplete",
  bonusMinutes: 3,
  ozzyPlan: { key: "agency", name: "Agency", active: true, subscriptionStatus: "active", testimonialsPerMonth: 3 },
  testimonialPurchases: { totalCount: 1, oneTimeCount: 0 },
};

describe("offer-gate for Ozzy Scale/Agency subscribers", () => {
  it("never marks an active Agency/Scale subscriber eligible for the $9 Launch Kit", () => {
    expect(offerLikelyEligible({ ...agencyUser, bonusMinutes: 0, testimonialPurchases: { totalCount: 0, oneTimeCount: 0 } })).toBe(false);
    expect(offerLikelyEligible(agencyUser)).toBe(false);
  });

  it("OutOfMinutes pitches extra single video top-ups and Manage Ozzy link instead of Need monthly videos Ozzy Agency", () => {
    const html = renderToStaticMarkup(h(OutOfMinutes, { user: agencyUser, placement: "create_generate" }));
    expect(html).toContain("Need more videos this month?");
    expect(html).toContain("Buy extra single videos");
    expect(html).toContain("Manage Ozzy Agency");
    expect(html).not.toContain("Need monthly videos?");
    expect(html).not.toContain("No subscription.");
    expect(html).not.toContain("first-video-card");
  });

  it("LaunchUpsell hides itself for active Ozzy Agency subscribers while still rendering for Launch Kit one-time buyers", () => {
    expect(renderToStaticMarkup(h(LaunchUpsell, { user: agencyUser, placement: "videos" }))).toBe("");

    const launchKitBuyer = {
      id: "u_lk",
      email: "buyer@acme.com",
      plan: "pending",
      subscriptionStatus: "incomplete",
      bonusMinutes: 3,
      ozzyPlan: null,
      testimonialPurchases: { totalCount: 1, oneTimeCount: 1 },
    };
    const upsellHtml = renderToStaticMarkup(h(LaunchUpsell, { user: launchKitBuyer, placement: "videos" }));
    expect(upsellHtml).toContain("5-video pack");
    expect(upsellHtml).toContain("Monthly option: Ozzy Agency");
  });
});
