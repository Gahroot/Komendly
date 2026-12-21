// The public Ozzy pricing page: same layout as the signed-in /ads/pricing (short heading, the three steps, the plans with
// one primary button on Ozzy Ad Department, plain "What you get", compact "All plans", one FAQ with cancel/refund first). Public and CDN-cached: no session reads on the server. It is rendered for a signed-out visitor (real $197 price,
// the $97 first month only as the honest condition); <PublicPricing> asks one read-only endpoint whether a signed-in
// visitor can really buy the $97 and shows it only then. "Ozzy runs your ads" is the one main offer (21 Dec 2026):
// Growth Autopilot shows first as the anchor, Ozzy Ad Department is the recommended pick (AdsPricing / OzzyOffer).
import Link from "next/link";
import { PlanQuestion } from "./_components/plan-question";
import { siteQuestionMode } from "@/lib/owner-growth/site-question-server";
import { Suspense } from "react";
import { BfcmBanner } from "@/components/ads/bfcm-offer";
import { BFCM_ENDS_AT, bfcmAnnualViewsForSale, isBfcmActive } from "@/lib/ads/bfcm";
import { PricingBeacon } from "@/components/analytics/pricing-beacon";
import { SiteHeader } from "@/components/site-header";
import { SiteFooter } from "@/components/site-footer";
import { PriceSurvey } from "@/components/testimonials/price-survey";
import { pricingViewer } from "@/lib/ads/first-month-viewer";
import { FIRST_VIDEO_OFFER } from "@/lib/first-video-offer";
import { formatCents } from "@/lib/ads/billing-format";
import { LaunchKitActions, LegacyPlanNotice } from "./_components/pricing-client";
import { CustomerVoices } from "@/components/proof/customer-voices";
import { PublicPricing } from "./_components/public-pricing";

type Search = { billing?: string; userId?: string; email?: string };

export default async function PricingPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const inquiryMode = siteQuestionMode();
  const yearly = sp.billing === "year";
  const cyberYear = isBfcmActive() ? bfcmAnnualViewsForSale().find((v) => v.plan === "ad_department") : undefined;
  // Signed-out answer only (no user read here): "after_free_ads", or "none" when the first month is not for sale at all.
  const { firstMonth } = await pricingViewer(null);
  // Only people just sent back from the testimonial-video sign-up or checkout (?userId&email) see that one-time offer.
  const claimingKit = Boolean(sp.userId && sp.email);
  return (
    <div className="min-h-screen text-foreground">
      <SiteHeader cta={false} />
      <PricingBeacon page="/pricing" />
      {/* CDN-cached page: the strip hides itself at the deadline; the checkout enforces it. */}
      {cyberYear && <div className="px-4"><BfcmBanner endsAt={BFCM_ENDS_AT.toISOString()} serverNow={new Date().toISOString()} text={`Pay for a year of ${cyberYear.name}: ${cyberYear.price} instead of ${cyberYear.twelveMonthly} for 12 monthly payments.`} href="/ads/bfcm" cta="See the Cyber Week price" /></div>}
      <div className="mx-auto max-w-2xl px-4 pt-6 empty:hidden sm:px-6"><Suspense fallback={null}><LegacyPlanNotice /></Suspense></div>
      <PublicPricing yearly={yearly} initialFirstMonth={firstMonth} cyber={cyberYear ? { price: cyberYear.price, twelveMonthly: cyberYear.twelveMonthly, href: "/ads/bfcm" } : undefined} />
      {inquiryMode && <PlanQuestion practice={inquiryMode === "practice"} />}
      <div className="-mt-12 pb-16"><Suspense fallback={null}><CustomerVoices placement="pricing_voices" /></Suspense></div>
      {claimingKit && (
        <section id="testimonial-packs" aria-labelledby="packs-h" className="glass mx-auto -mt-10 mb-16 max-w-2xl rounded-2xl p-5 sm:p-6">
          <h2 id="packs-h" className="font-display text-xl font-medium">Your testimonial video offer</h2>
          <p className="mt-1 text-sm text-muted-foreground">A separate product from the ad plans above: {FIRST_VIDEO_OFFER.name}, {FIRST_VIDEO_OFFER.minutes} AI video testimonials from your real reviews, {formatCents(FIRST_VIDEO_OFFER.priceCents)} once.</p>
          <div className="mt-4 flex flex-wrap gap-3"><Suspense fallback={null}><LaunchKitActions /></Suspense></div>
        </section>
      )}
      <p className="mx-auto max-w-2xl px-4 pb-8 text-sm text-muted-foreground sm:px-6">Sell online? <Link href="/free-ads/online" className="underline underline-offset-4">Try the free store ad pack</Link> before choosing a plan.</p>
      <SiteFooter />
      <PriceSurvey placement="pricing" trigger="visitor" />
    </div>
  );
}
