import { TestimonialGate } from "@/components/hub/testimonial-gate";
import { redirectAdsCustomersToAds } from "@/lib/hub/customer-kind-server";

export const dynamic = "force-dynamic";

export default async function CreateTestimonialLayout({ children }: { children: React.ReactNode }) {
  // An ads customer would only meet the "Premium" gate here: send them to their ads. Testimonial customers (and anyone unsure) get the gate/flow as before.
  await redirectAdsCustomersToAds();
  return <TestimonialGate>{children}</TestimonialGate>;
}
