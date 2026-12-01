import type { Metadata } from "next";
import { BfcmBanner } from "@/components/ads/bfcm-offer";
import { BFCM_ENDS_AT, bfcmPricingLine, isBfcmActive } from "@/lib/ads/bfcm";
import { PricingBeacon } from "@/components/analytics/pricing-beacon";
import { AdsNav } from "@/components/ads/ads-nav";
import { OzzyPricing, TestimonialPackLinks } from "@/components/billing/ozzy-pricing";
import { StudioFooter } from "@/components/studio/studio-footer";
import { getCurrentUser } from "@/lib/auth";
import { planCheckoutPath } from "@/lib/ads/plan-checkout";
import { foundingSpotsLeft } from "@/lib/ads/founding-spots";
import { prisma } from "@/lib/prisma";
import { AUTOPILOT_SELLING, HERO_HEADLINE, HERO_OUTCOME, HERO_PRICE_LINE, PUBLIC_OFFER } from "@/lib/ads/public-offer";
import { DIY_OFFER_LINE, DIY_OUTCOME, DREAM_HEADLINE } from "@/lib/ads/dream-copy";

export const metadata: Metadata = {
  title: "Pricing: Facebook ads for local businesses",
  // Done for you (Growth Autopilot) only while it is on sale; otherwise Ozzy Ad Department (you post the ads).
  description: AUTOPILOT_SELLING
    ? `${HERO_HEADLINE}. ${HERO_OUTCOME} ${HERO_PRICE_LINE}. You pay ad spend to Meta separately. Start free with ${PUBLIC_OFFER.freeAds} ads, no card.`
    : `${DREAM_HEADLINE}. ${DIY_OUTCOME} ${DIY_OFFER_LINE}. Start free with ${PUBLIC_OFFER.freeAds} ads, no card.`,
  alternates: { canonical: "/pricing" },
};

/** Ozzy pricing (same as /pricing). Buying happens on /ads/billing (signed in); signed-out visitors sign up first. */
export default async function AdsPricingPage({ searchParams }: { searchParams: Promise<{ billing?: string }> }) {
  const yearly = (await searchParams).billing === "year";
  const [user, spotsLeft] = await Promise.all([getCurrentUser(), AUTOPILOT_SELLING ? foundingSpotsLeft(prisma).catch(() => null) : null]);
  const signedIn = Boolean(user);
  const billingPath = yearly ? "/ads/billing?billing=year" : "/ads/billing";
  return (
    <div className="min-h-screen">
      <AdsNav signedIn={signedIn} />
      <PricingBeacon page="/ads/pricing" />
      {isBfcmActive() && <div className="px-4"><BfcmBanner endsAt={BFCM_ENDS_AT.toISOString()} serverNow={new Date().toISOString()} text={bfcmPricingLine()} href="/ads/bfcm" cta="See the Cyber Week prices" /></div>}
      <OzzyPricing
        yearly={yearly}
        basePath="/ads/pricing"
        planHref={(plan, y = yearly) => {
          const path = plan ? planCheckoutPath(plan, y) : billingPath;
          return signedIn ? path : `/ads/signup?next=${encodeURIComponent(path)}`;
        }}
        freeHref={signedIn ? "/studio" : "/ads/signup?next=%2Fstudio"}
        spotsLeft={spotsLeft}
        testimonialActions={<TestimonialPackLinks signedIn={signedIn} />}
      />
      <StudioFooter />
    </div>
  );
}
