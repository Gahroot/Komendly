import type { Metadata } from "next";
import { BfcmBanner } from "@/components/ads/bfcm-offer";
import { BFCM_ENDS_AT, bfcmAnnualViewsForSale, isBfcmActive } from "@/lib/ads/bfcm";
import { PricingBeacon } from "@/components/analytics/pricing-beacon";
import { AdsNav } from "@/components/ads/ads-nav";
import { AdsPricing } from "@/components/billing/ads-pricing";
import { StudioFooter } from "@/components/studio/studio-footer";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { shopifyBillingFor } from "@/lib/shopify/billing-mode";
import { freeAdsHref, planCheckoutPath } from "@/lib/ads/plan-checkout";
import { pricingViewer } from "@/lib/ads/first-month-viewer";
import { PUBLIC_OFFER } from "@/lib/ads/public-offer";
import { OZZY_DEPT_PRICE_LINE, OZZY_HEADLINE, OZZY_SPEND_LINE } from "@/lib/ads/ozzy-offer";

export const metadata: Metadata = {
  // absolute: the root title template would append the site name.
  title: { absolute: "Pricing: Ozzy runs your store's Facebook and Instagram ads" },
  // The one main offer (founder decision 21 Dec 2026): Ozzy Ad Department recommended, Growth Autopilot shown as the anchor.
  description: `${OZZY_HEADLINE}, with your OK on every launch. ${PUBLIC_OFFER.diyName}: ${OZZY_DEPT_PRICE_LINE}. ${OZZY_SPEND_LINE} Start with ${PUBLIC_OFFER.freeAds} free ads, no card.`,
  alternates: { canonical: "/pricing" },
};

/**
 * Ozzy pricing for ads customers. Buying happens on /ads/billing (signed in); signed-out visitors sign up first.
 * The $97 first month is shown only to a viewer who can really buy it (pricingViewer); the button then goes through the
 * first-month checkout (/ads/billing?plan=ad_department opens it: see autoCheckoutRequest), else the normal $197 checkout.
 */
export default async function AdsPricingPage({ searchParams }: { searchParams: Promise<{ billing?: string }> }) {
  const yearly = (await searchParams).billing === "year";
  const user = await getCurrentUser();
  // Shopify-billed stores see their plan on the billing page, not our Stripe price list.
  if (user && (await shopifyBillingFor({ userId: user.id }))) redirect("/ads/billing");
  const signedIn = Boolean(user);
  const { firstMonth, onPlan } = await pricingViewer(user);
  const cyberOn = isBfcmActive();
  const cyberYear = cyberOn ? bfcmAnnualViewsForSale().find((v) => v.plan === "ad_department") : undefined;
  return (
    <div className="min-h-screen">
      <AdsNav signedIn={signedIn} />
      <PricingBeacon page="/ads/pricing" />
      {cyberYear && <div className="px-4"><BfcmBanner endsAt={BFCM_ENDS_AT.toISOString()} serverNow={new Date().toISOString()} text={`Pay for a year of ${cyberYear.name}: ${cyberYear.price} instead of ${cyberYear.twelveMonthly} for 12 monthly payments.`} href="/ads/bfcm" cta="See the Cyber Week price" /></div>}
      <AdsPricing
        yearly={yearly}
        basePath="/ads/pricing"
        planHref={(plan, y = yearly) => {
          const path = plan ? planCheckoutPath(plan, y) : y ? "/ads/billing?billing=year" : "/ads/billing";
          return signedIn ? path : `/ads/signup?next=${encodeURIComponent(path)}`;
        }}
        freeHref={freeAdsHref(signedIn)}
        firstMonth={firstMonth}
        onPlan={onPlan}
        cyber={cyberYear ? { price: cyberYear.price, twelveMonthly: cyberYear.twelveMonthly, href: "/ads/bfcm" } : undefined}
      />
      <StudioFooter />
    </div>
  );
}
