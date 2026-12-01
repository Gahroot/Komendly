// Which "Billing" page a person lands on: ads customers (and anyone new) get /ads/billing; only people who actually have
// testimonial videos or an old testimonial plan keep the old /dashboard/billing page.
import { describe, expect, it } from "vitest";
import { billingHomeHref } from "../plan-checkout";

describe("billingHomeHref", () => {
  it("an ads customer on a paid Ozzy plan goes to /ads/billing", () => {
    expect(billingHomeHref({ paidOzzyPlan: true, legacyTestimonialPlan: false, testimonialMinutes: 0 })).toBe("/ads/billing");
  });
  it("a new person with nothing (free ads only) goes to /ads/billing", () => {
    expect(billingHomeHref({ paidOzzyPlan: false, legacyTestimonialPlan: false, testimonialMinutes: 0 })).toBe("/ads/billing");
  });
  it("someone who bought testimonial videos (minutes or an old plan) and has no Ozzy plan keeps /dashboard/billing", () => {
    expect(billingHomeHref({ paidOzzyPlan: false, legacyTestimonialPlan: true, testimonialMinutes: 0 })).toBe("/dashboard/billing");
    expect(billingHomeHref({ paidOzzyPlan: false, legacyTestimonialPlan: false, testimonialMinutes: 3 })).toBe("/dashboard/billing");
  });
  it("a paid Ozzy plan wins even when old testimonial minutes are left over", () => {
    expect(billingHomeHref({ paidOzzyPlan: true, legacyTestimonialPlan: true, testimonialMinutes: 5 })).toBe("/ads/billing");
  });
});
