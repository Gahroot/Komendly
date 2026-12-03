import type { Metadata } from "next";
import { TestiStudio } from "@/components/testimonials/testi-studio";
import { AUTOPILOT_SELLING, HERO_PRICE_LINE, PUBLIC_OFFER } from "@/lib/ads/public-offer";
import { DIY_OFFER_LINE, DIY_OUTCOME, DREAM_HEADLINE } from "@/lib/ads/dream-copy";

// Done for you (Growth Autopilot) only while it is on sale; otherwise Ozzy Ad Department (you post the ads).
const DESC = AUTOPILOT_SELLING
  ? `We run your Facebook and Instagram ads and email you the leads within minutes. ${HERO_PRICE_LINE}. You pay ad spend to Meta separately. Start free with ${PUBLIC_OFFER.freeAds} ads, no card.`
  : `${DIY_OUTCOME} ${DIY_OFFER_LINE}. Start free with ${PUBLIC_OFFER.freeAds} ads, no card.`;

export const metadata: Metadata = {
  // absolute: the root title template would append " | Komendly".
  title: { absolute: "Pricing: Facebook and Instagram ads for online stores" },
  description: DESC,
  openGraph: { title: DREAM_HEADLINE, description: DESC, type: "website", url: "https://www.komendly.com/pricing" },
  alternates: { canonical: "/pricing" },
  twitter: { title: DREAM_HEADLINE, description: DESC, card: "summary_large_image" },
};

export default function PricingLayout({ children }: { children: React.ReactNode }) {
  return <TestiStudio>{children}</TestiStudio>;
}
