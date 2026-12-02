// Is this person an ADS customer or a TESTIMONIAL-VIDEO customer? One rule for the whole /dashboard area. Pure (client-safe).
//
// RULE. Every signed-in person has an ads workspace (getOrCreateWorkspace creates it), so "ads customer" means:
//   has an ads workspace AND has no testimonial access.
// Testimonial access = canMakeTestimonials(user) (admin, an active old starter/pro/enterprise plan, bought testimonial
// minutes, or testimonial videos still left to make, e.g. the Scale/Agency monthly ones) OR they have already made a
// testimonial video (so their /dashboard/videos keeps working after the plan or minutes run out).
// Anyone unsure (no workspace known, a lookup failed) is treated as NOT an ads customer: they keep the old pages.
// The Billing link uses the same facts (billingHomeHref in lib/ads/plan-checkout.ts + isLegacyTestimonialPlan/isPaidOzzyPlan here).
import { canMakeTestimonials, type HubUserInput } from "./summary";

/** ads = ads only; testimonial = testimonial videos only; both = a paid Ozzy plan AND testimonial access; unknown = could not tell. */
export type CustomerKind = "ads" | "testimonial" | "both" | "unknown";

/** Where an ads customer's work lives. */
export const ADS_HOME = "/ads/app";

export interface CustomerFacts {
  /** An ads workspace exists for this person. */
  hasAdsWorkspace: boolean;
  /** The testimonial fields on the account (same shape the hub already uses). */
  user: HubUserInput;
  /** On an active paid Ozzy ads plan (isPaidOzzyPlan). */
  paidOzzyPlan: boolean;
  /** At least one testimonial video exists for this person (GeneratedVideo or FalCompositeVideo). */
  madeTestimonialVideos: boolean;
}

/** True when the person can still use, or has used, the old testimonial-video product. */
export function hasTestimonialAccess(f: Pick<CustomerFacts, "user" | "madeTestimonialVideos">): boolean {
  return canMakeTestimonials(f.user) || f.madeTestimonialVideos;
}

export function customerKind(f: CustomerFacts): CustomerKind {
  const testimonial = hasTestimonialAccess(f);
  if (!f.hasAdsWorkspace) return testimonial ? "testimonial" : "unknown";
  if (!testimonial) return "ads";
  return f.paidOzzyPlan ? "both" : "testimonial";
}

/** Only a certain ads-only customer is moved off the video pages; "unknown" and everyone with testimonials keep them. */
export function isAdsOnly(kind: CustomerKind): boolean {
  return kind === "ads";
}

/**
 * Where "Go home" / "Back to my ads" points on an error or 404 page. `signedInUser` is the /api/auth/me user (or null).
 * Signed-in ads customer: their ads. Signed-in testimonial customer: their dashboard. Signed out or unknown: the public home.
 */
export function homeLinkFor(signedInUser: HubUserInput | null): { href: string; label: string } {
  if (!signedInUser) return { href: "/", label: "Go home" };
  const kind = customerKind({ hasAdsWorkspace: true, user: signedInUser, paidOzzyPlan: false, madeTestimonialVideos: false });
  return isAdsOnly(kind) ? { href: ADS_HOME, label: "Back to my ads" } : { href: "/dashboard", label: "Go home" };
}
