import type { Metadata } from "next";
import { TestiStudio } from "@/components/testimonials/testi-studio";
import { PUBLIC_OFFER } from "@/lib/ads/public-offer";
import { OZZY_DEPT_PRICE_LINE, OZZY_HEADLINE, OZZY_SPEND_LINE } from "@/lib/ads/ozzy-offer";

// The one main offer (founder decision 21 Dec 2026): Ozzy runs your store's ads; Ozzy Ad Department is the recommended plan.
const DESC = `${OZZY_HEADLINE}, with your OK on every launch. ${PUBLIC_OFFER.diyName}: ${OZZY_DEPT_PRICE_LINE}. ${OZZY_SPEND_LINE} Start with ${PUBLIC_OFFER.freeAds} free ads, no card.`;
const TITLE = "Pricing: Ozzy runs your store's Facebook and Instagram ads";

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
