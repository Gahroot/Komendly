import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { getOrCreateWorkspace } from "@/lib/ads/workspace";
import { isLegacyTestimonialPlan, isPaidOzzyPlan } from "@/lib/hub/summary";
import { shopifyBillingFor } from "@/lib/shopify/billing-mode";

export const dynamic = "force-dynamic";

/**
 * /dashboard/billing is the testimonial-video page (Launch Kit, video packs, the old plans). A person on an Ozzy ads plan
 * who never bought testimonial videos has nothing to do here: send them to /ads/billing. Everyone else keeps this page.
 */
export default async function TestimonialBillingLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  // A store billed by Shopify never sees this Stripe page.
  if (user && (await shopifyBillingFor({ userId: user.id }))) redirect("/ads/billing");
  if (user) {
    const ws = await getOrCreateWorkspace(user);
    const boughtTestimonials = isLegacyTestimonialPlan(user) || user.bonusMinutes > 0;
    if (isPaidOzzyPlan(ws) && !boughtTestimonials) redirect("/ads/billing");
  }
  return children;
}
