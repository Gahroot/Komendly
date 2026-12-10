import type { Metadata } from "next";
import { TestiStudio } from "@/components/testimonials/testi-studio";
import { AUTOPILOT_SELLING, HERO_PRICE_LINE, PUBLIC_OFFER } from "@/lib/ads/public-offer";

// Done for you (Growth Autopilot) only while it is on sale; otherwise Ozzy Ad Department (you post the ads).
const DESC = AUTOPILOT_SELLING
  ? `We run your Facebook and Instagram ads and email you the leads within minutes. ${HERO_PRICE_LINE}. You pay ad spend to Meta separately. Start free with ${PUBLIC_OFFER.freeAds} ads, no card.`
  : `${PUBLIC_OFFER.diyName}: ${PUBLIC_OFFER.diyPrice}/month for weekly ads and a coach. ${PUBLIC_OFFER.diyFirstMonth} first month if you start within ${PUBLIC_OFFER.launchWindowHours} hours of getting your free ads. You post them.`;
const TITLE = AUTOPILOT_SELLING ? `${PUBLIC_OFFER.heroName} Pricing` : "Pricing: your AI ad department for online stores";

export const metadata: Metadata = {
  // absolute: the root title template would append " | Komendly".
  title: { absolute: TITLE },
  description: DESC,
  openGraph: { title: TITLE, description: DESC, type: "website", url: "https://www.komendly.com/pricing" },
  alternates: { canonical: "/pricing" },
  twitter: { title: TITLE, description: DESC, card: "summary_large_image" },
};

export default function PricingLayout({ children }: { children: React.ReactNode }) {
  return <TestiStudio>{children}</TestiStudio>;
}
