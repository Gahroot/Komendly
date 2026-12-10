import type { Metadata } from "next";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { getVariant } from "@/lib/analytics/server-experiments";
import { DeviceCookie } from "@/components/ads/device-cookie";
import { TrackOnMount } from "@/components/analytics/track-on-mount";
import { fraunces } from "@/components/studio/fonts";
import { StudioClosing } from "@/components/studio/studio-closing";
import { ProofCard } from "@/components/proof/proof-card";
import { CustomerVoices } from "@/components/proof/customer-voices";
import { StudioFooter } from "@/components/studio/studio-footer";
import { StudioGallery } from "@/components/studio/studio-gallery";
import { StudioHero } from "@/components/studio/studio-hero";
import { StudioJourney } from "@/components/studio/studio-journey";
import { StudioNav } from "@/components/studio/studio-nav";
import { StudioRoot } from "@/components/studio/studio-spell";
import "@/components/studio/studio.css";
import { graph, jsonLdString, softwareApplicationJsonLd } from "@/lib/seo/jsonld";
import { AUTOPILOT_SELLING, DIY_PLAN, HERO_PLAN, POSITIONING_DESCRIPTION, POSITIONING_TITLE, PUBLIC_OFFER } from "@/lib/ads/public-offer";
import { DREAM_HEADLINE } from "@/lib/ads/dream-copy";
import { planCheckoutPath } from "@/lib/ads/plan-checkout";
import { pricingViewer, type PricingViewer } from "@/lib/ads/first-month-viewer";
import { TeamOffer } from "@/components/billing/team-offer";
import { DiyOffer } from "@/components/billing/diy-offer";
import { foundingSpotsLeft } from "@/lib/ads/founding-spots";
import { prisma } from "@/lib/prisma";
import { serveVariantForVisitor } from "@/lib/offer-intel/server";
import { ExposeOnMount } from "@/components/experiments/expose-on-mount";
import { BfcmBanner } from "@/components/ads/bfcm-offer";
import { BFCM_ENDS_AT, BFCM_UNLOCK_BONUS_CREDITS, isBfcmActive } from "@/lib/ads/bfcm";
import { UNLOCK_PACK } from "@/lib/ads/billing-config";

export const metadata: Metadata = {
  // Outcome-first (offer-hormozi-2026-12.md): what you get, not "an AI ad generator" (that stays a keyword in layout.tsx).
  title: { absolute: AUTOPILOT_SELLING ? `Komendly — ${DREAM_HEADLINE}` : POSITIONING_TITLE },
  description: AUTOPILOT_SELLING
    ? `${DREAM_HEADLINE}. Start with ${PUBLIC_OFFER.freeAds} free ads, no card.`
    : POSITIONING_DESCRIPTION,
  alternates: { canonical: "/" },
};

const jsonLd = graph(softwareApplicationJsonLd());
// Growth Autopilot (done for you) only while it is on sale (AUTOPILOT_SELLING); otherwise Ozzy Ad Department leads.
const hirePath = planCheckoutPath(HERO_PLAN.key, false);
const diyPath = planCheckoutPath(DIY_PLAN.key, false);
const withSignup = (signedIn: boolean, path: string) => (signedIn ? path : `/ads/signup?next=${encodeURIComponent(path)}`);

export default async function HomePage() {
  const [user, heroVariant, spotsLeft, offerExp] = await Promise.all([getCurrentUser(), getVariant("home_hero"), AUTOPILOT_SELLING ? foundingSpotsLeft(prisma).catch(() => null) : null, AUTOPILOT_SELLING ? serveVariantForVisitor("home_headline_outcome_vs_free_first") : null]);
  const signedIn = Boolean(user);
  // The $97 first month is shown only to a viewer who can really buy it (same server facts the checkout enforces).
  // If the lookup fails, say nothing about $97 rather than guess.
  const viewer: PricingViewer = AUTOPILOT_SELLING ? { firstMonth: { state: "none" }, onPlan: false } : await pricingViewer(user).catch(() => ({ firstMonth: { state: "none" }, onPlan: false }));
  return (
    <StudioRoot className={`${fraunces.variable} min-h-screen`}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdString(jsonLd) }} />
      <DeviceCookie />
      <TrackOnMount event="landing_view" params={{ signed_in: signedIn }} />
      <div className="absolute inset-x-0 top-0 z-20"><StudioNav signedIn={signedIn} /></div>
      <main>
        <StudioHero signedIn={signedIn} variant={heroVariant} offer={offerExp?.payload ?? null} />
        {offerExp && <ExposeOnMount experimentKey="home_headline_outcome_vs_free_first" />}
        <div className="relative bg-[linear-gradient(180deg,#140818,#0c0820_30%)]">
          <section className="mx-auto max-w-6xl px-4 pt-10 sm:px-6 sm:pt-12" aria-label="A customer on video"><ProofCard who="max" placement="home_under_hero" /></section>
          {isBfcmActive() && <div className="px-4 pt-6"><BfcmBanner endsAt={BFCM_ENDS_AT.toISOString()} serverNow={new Date().toISOString()} href="/black-friday" cta="Get my free ads" text={`Cyber Week: ${PUBLIC_OFFER.freeAds} free ads from your website. Then get the rest of your pack for $${UNLOCK_PACK.priceCents / 100} with ${UNLOCK_PACK.credits + BFCM_UNLOCK_BONUS_CREDITS} credits for new ads (normally ${UNLOCK_PACK.credits}).`} /></div>}
          <section className="mx-auto max-w-6xl px-4 pt-16 sm:px-6 sm:pt-20">
            {AUTOPILOT_SELLING ? <TeamOffer hireHref={withSignup(signedIn, hirePath)} freeHref="/#studio-url" spotsLeft={spotsLeft} /> : <DiyOffer startHref={withSignup(signedIn, diyPath)} freeHref="/#studio-url" firstMonth={viewer.firstMonth} onPlan={viewer.onPlan} />}
          </section>
          <section className="mx-auto max-w-6xl px-4 pt-12 sm:px-6" aria-label="From the founder"><ProofCard who="nolan" placement="home_by_offer" /></section>
          <div className="pt-6"><CustomerVoices placement="home_voices" /></div>
          <StudioJourney />
          <StudioTeaser />
          <StudioGallery />
          <StudioClosing />
          <StudioFooter />
        </div>
      </main>
    </StudioRoot>
  );
}

/** "New: Ozzy Studio" banner: one real example render, links to the public Studio page. */
function StudioTeaser() {
  return (
    <section className="mx-auto max-w-6xl px-4 pt-12 sm:px-6" aria-labelledby="studio-teaser-title">
      <div className="grid items-center gap-8 rounded-3xl border border-border bg-[oklch(0.18_0.06_295/0.7)] p-6 sm:p-10 md:grid-cols-[1fr_auto]">
        <div className="space-y-4">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">New · Ozzy Studio</p>
          <h2 id="studio-teaser-title" className="font-display text-3xl font-medium tracking-[-0.02em] sm:text-4xl">Ozzy makes videos too. Tell him what you want.</h2>
          <p className="max-w-xl text-muted-foreground">Chat with Ozzy to make video ads, motion graphics and logo animations. Or send him your footage, and he cuts it into an ad with captions. Your first video is free.</p>
          <Link href="/ozzy-studio" className="spellbar__cta inline-flex h-12 items-center justify-center rounded-2xl px-6 font-semibold">Meet Ozzy Studio</Link>
        </div>
        <video className="mx-auto aspect-[9/16] w-40 rounded-2xl border border-border bg-[#0c0820] object-cover sm:w-48" src="/studio-examples/ad43.mp4" poster="/studio-examples/ad43.jpg" controls playsInline preload="none" aria-label="Example hype ad made with Ozzy's motion engine" />
      </div>
    </section>
  );
}
