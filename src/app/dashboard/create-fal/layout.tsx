import { TestimonialGate } from "@/components/hub/testimonial-gate";
import { redirectAdsCustomersToAds } from "@/lib/hub/customer-kind-server";

export const dynamic = "force-dynamic";

export default async function CreateTestimonialLayout({ children }: { children: React.ReactNode }) {
  // Same as the other old video pages: an ads customer would only meet the "Premium" gate here, so send them to Ozzy Studio.
  await redirectAdsCustomersToAds({ to: "/studio" });
  return <TestimonialGate>{children}</TestimonialGate>;
}
