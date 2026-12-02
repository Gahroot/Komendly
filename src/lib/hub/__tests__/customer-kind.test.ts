// Ads customer or testimonial-video customer: the one rule behind the /dashboard hub, the video-only redirects, the menu and the 404 button.
import { describe, expect, it } from "vitest";
import { ADS_HOME, customerKind, hasTestimonialAccess, homeLinkFor, isAdsOnly, type CustomerFacts } from "../customer-kind";
import type { HubUserInput } from "../summary";

const user = (over: Partial<HubUserInput> = {}): HubUserInput => ({ plan: "pending", subscriptionStatus: "incomplete", minutesLimit: 0, minutesUsed: 0, bonusMinutes: 0, isAdmin: false, ...over });
const facts = (over: Partial<Omit<CustomerFacts, "user">> & { user?: Partial<HubUserInput> } = {}): CustomerFacts => {
  const { user: userOver, ...rest } = over;
  return { hasAdsWorkspace: true, paidOzzyPlan: false, madeTestimonialVideos: false, ...rest, user: user(userOver) };
};

describe("customerKind", () => {
  it("an ads workspace and nothing testimonial = ads (free trial or paid Ozzy plan)", () => {
    expect(customerKind(facts())).toBe("ads");
    expect(customerKind(facts({ paidOzzyPlan: true }))).toBe("ads");
  });
  it("every way to have testimonial access = not an ads-only customer", () => {
    expect(customerKind(facts({ user: { plan: "pro", subscriptionStatus: "active" } }))).toBe("testimonial"); // old plan
    expect(customerKind(facts({ user: { plan: "starter", subscriptionStatus: "trialing" } }))).toBe("testimonial");
    expect(customerKind(facts({ user: { bonusMinutes: 3 } }))).toBe("testimonial"); // bought minutes (Launch Kit / packs)
    expect(customerKind(facts({ user: { minutesLimit: 1, minutesUsed: 0 } }))).toBe("testimonial"); // Scale/Agency monthly video left
    expect(customerKind(facts({ user: { isAdmin: true } }))).toBe("testimonial");
    expect(customerKind(facts({ madeTestimonialVideos: true }))).toBe("testimonial"); // used it before, keeps /dashboard/videos
  });
  it("a paid Ozzy plan AND testimonial access = both (keeps everything)", () => {
    expect(customerKind(facts({ paidOzzyPlan: true, user: { plan: "pro", subscriptionStatus: "active" } }))).toBe("both");
    expect(customerKind(facts({ paidOzzyPlan: true, user: { bonusMinutes: 2 } }))).toBe("both");
    expect(customerKind(facts({ paidOzzyPlan: true, madeTestimonialVideos: true }))).toBe("both");
  });
  it("an old plan that is no longer active, and used-up minutes, do not count", () => {
    expect(customerKind(facts({ user: { plan: "pro", subscriptionStatus: "canceled" } }))).toBe("ads");
    expect(customerKind(facts({ user: { minutesLimit: 3, minutesUsed: 3 } }))).toBe("ads");
  });
  it("no ads workspace known: never ads (unsure keeps the old pages)", () => {
    expect(customerKind(facts({ hasAdsWorkspace: false }))).toBe("unknown");
    expect(customerKind(facts({ hasAdsWorkspace: false, user: { bonusMinutes: 1 } }))).toBe("testimonial");
  });
});

describe("isAdsOnly / hasTestimonialAccess", () => {
  it("only a certain 'ads' answer moves someone off the video pages", () => {
    expect(isAdsOnly("ads")).toBe(true);
    for (const k of ["testimonial", "both", "unknown"] as const) expect(isAdsOnly(k)).toBe(false);
  });
  it("hasTestimonialAccess follows canMakeTestimonials plus past videos", () => {
    expect(hasTestimonialAccess({ user: user(), madeTestimonialVideos: false })).toBe(false);
    expect(hasTestimonialAccess({ user: user(), madeTestimonialVideos: true })).toBe(true);
  });
});

describe("homeLinkFor (404 / error button)", () => {
  it("signed out: Go home to the public page", () => {
    expect(homeLinkFor(null)).toEqual({ href: "/", label: "Go home" });
  });
  it("signed-in ads customer: Back to my ads", () => {
    expect(homeLinkFor(user())).toEqual({ href: ADS_HOME, label: "Back to my ads" });
    expect(ADS_HOME).toBe("/ads/app");
  });
  it("signed-in testimonial customer: Go home to their dashboard", () => {
    expect(homeLinkFor(user({ bonusMinutes: 2 }))).toEqual({ href: "/dashboard", label: "Go home" });
  });
});
