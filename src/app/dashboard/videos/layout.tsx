import { redirectAdsCustomersToAds } from "@/lib/hub/customer-kind-server";

import type { Metadata } from "next";

export const metadata: Metadata = { title: { absolute: "Your videos" } };
export const dynamic = "force-dynamic";

/** Testimonial videos are the older product: an ads customer is sent to their ads instead of an empty video screen. */
export default async function VideosLayout({ children }: { children: React.ReactNode }) {
  await redirectAdsCustomersToAds();
  return children;
}
