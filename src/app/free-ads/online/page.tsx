import { FilmShowcase } from "@/components/ozzy-films/film-showcase";
import { films } from "@/lib/ozzy-films";
import type { Metadata } from "next";
import Link from "next/link";
import { Check, ShieldCheck } from "lucide-react";
import { DeviceCookie } from "@/components/ads/device-cookie";
import { FreeAdsUrlForm } from "@/components/ads/free-ads-url-form";
import { TrackOnMount } from "@/components/analytics/track-on-mount";
import { ProofCard } from "@/components/proof/proof-card";
import { fraunces } from "@/components/studio/fonts";
import { StudioFooter } from "@/components/studio/studio-footer";
import { StudioNav } from "@/components/studio/studio-nav";
import { StudioRoot } from "@/components/studio/studio-spell";
import "@/components/studio/studio.css";
import { OzzyOffer } from "@/components/billing/ozzy-offer";
import { GiveawayBanner } from "@/components/giveaway/giveaway-banner";
import { ADS_GUARANTEE, UNLOCK_PACK } from "@/lib/ads/billing-config";
import { FREE_TRIAL_ADS } from "@/lib/ads/bonus-access";
import { OZZY_COPY, OZZY_OK_LINE, OZZY_SPEND_LINE } from "@/lib/ads/ozzy-offer";
import { planCheckoutPath } from "@/lib/ads/plan-checkout";
import { DIY_PLAN, HERO_PLAN, PUBLIC_OFFER } from "@/lib/ads/public-offer";

// Cold-traffic landing page for online stores (market pick 3 Dec 2026: stores, ideally ones already running ads): the always-on Meta
// campaign from Dec 2026 points here. Same free pack, form and no-card terms as /free-ads; only the words change.
// Static on purpose (publicly cacheable); first touch is stored by the middleware. Phone first, one field, plain words.
// 21 Dec 2026: the page tells the one main offer, "Ozzy runs your ads" (copy: src/lib/ads/ozzy-offer.ts); the free pack is step 1.
const TITLE = "Ozzy Makes and Runs Your Store's Ads";
const DESCRIPTION = `Paste your store link for ${FREE_TRIAL_ADS} free ads made from your store. No card. Then Ozzy makes new ones every week and sets them up in your own Facebook or Google ad account when you say OK.`;
const signup = (path: string) => `/ads/signup?next=${encodeURIComponent(path)}`;

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/free-ads/online" },
  openGraph: { title: TITLE, description: DESCRIPTION, url: "/free-ads/online" },
};

const ONLINE_HERO = {
  badge: "For online stores",
  headline: OZZY_COPY.store.headline,
  sub: `Start with ${FREE_TRIAL_ADS} free ads made from your store, no card. Like them? Ozzy keeps going: fresh ads every week, set up in your own Facebook or Google ad account when you say OK.`,
};

const STACK = [
  { what: `${FREE_TRIAL_ADS} ready-to-post ads, free`, worth: "Made from your own store" },
  { what: "The words for every ad", worth: "Headlines and text written from what you sell" },
  { what: "Your logo and colors", worth: "Every ad looks like your brand, not a template" },
  { what: "The rest of the pack, with an animated video ad", worth: `Unlock it once for $${UNLOCK_PACK.priceCents / 100}, if you want it` },
];


const FAQ = [
  { q: "Is it free?", a: `Yes. Your ${FREE_TRIAL_ADS} free ads need no card. You pay only if you want the rest of the pack ($${UNLOCK_PACK.priceCents / 100} once) or a plan.` },
  { q: "Does it work for a Shopify store?", a: "Yes. Paste the page where people buy from you. If we can't read it, you can describe what you sell in a few words instead." },
  { q: "Do I need to be good with computers?", a: "No. If you can paste a link, you can do this. We do the design and the writing." },
  { q: "Where can I run the ads?", a: `Download your free ads and post them anywhere you like. The free pack does not launch campaigns. On ${PUBLIC_OFFER.diyName}, Ozzy sets the ads you pick up in your own Facebook or Google ad account when you say OK, paused until you turn them on.` },
  { q: "Who pays for the ads on Facebook and Google?", a: `${OZZY_SPEND_LINE} Komendly never bills your ad spend.` },
  { q: "What if I upgrade and don't like it?", a: `Paid plans are covered by ${ADS_GUARANTEE} We can't promise leads or sales.` },
];

const TRUST = ["No card needed", "One free pack per website and device; network limits apply"];

function Cta({ id }: { id: string }) {
  return (
    <div className="w-full max-w-2xl">
      <FreeAdsUrlForm id={id} />
      <ul className="mt-1 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-base text-foreground/90">
        {TRUST.map((t) => (
          <li key={t} className="inline-flex items-center gap-1.5"><Check aria-hidden className="size-4 text-[var(--studio-gold)]" />{t}</li>
        ))}
      </ul>
    </div>
  );
}

export default function FreeAdsOnlinePage() {
  return (
    <StudioRoot className={`${fraunces.variable} min-h-screen bg-[#0c0820]`}>
      <DeviceCookie />
      <TrackOnMount event="landing_view" params={{ page: "free_ads_online" }} />
      <StudioNav signedIn={false} minimal />
      <main>
        <GiveawayBanner className="pt-2" />
        <section className="mx-auto flex max-w-3xl flex-col items-center px-4 pb-12 pt-3 text-center sm:px-6 sm:pt-14" aria-labelledby="offer-title">
          <p className="inline-flex items-center gap-2 rounded-full border border-border px-4 py-1.5 text-sm font-semibold uppercase tracking-[0.1em] text-[var(--studio-gold)]">{ONLINE_HERO.badge}</p>
          <h1 id="offer-title" className="font-display mt-3 text-balance text-[2.4rem] font-medium leading-[1.08] tracking-[-0.02em] sm:text-6xl">{ONLINE_HERO.headline}</h1>
          <p className="mt-3 max-w-xl text-pretty text-lg text-foreground/90 sm:text-xl">{ONLINE_HERO.sub}</p>
          <div id="start" className="mt-5 flex w-full justify-center"><Cta id="hero" /></div>
        </section>

        <section className="mx-auto max-w-3xl px-4 pb-14 sm:px-6" aria-label="A customer on video"><ProofCard who="max" placement="free_ads_online_under_hero" /></section>

        <section className="mx-auto max-w-3xl px-4 pb-14 sm:px-6" aria-labelledby="stack-title">
          <h2 id="stack-title" className="font-display text-3xl font-medium tracking-[-0.02em] sm:text-4xl">What&apos;s in your free pack</h2>
          <ul className="mt-6 divide-y divide-border rounded-xl border border-border">
            {STACK.map((s) => (
              <li key={s.what} className="flex items-start gap-3 p-4">
                <Check aria-hidden className="mt-1 size-5 shrink-0 text-[var(--studio-gold)]" />
                <div><p className="text-lg font-medium">{s.what}</p><p className="text-base text-foreground/80">{s.worth}</p></div>
              </li>
            ))}
            <li className="flex items-center justify-between p-4 text-lg font-semibold"><span>Your price</span><span className="text-[var(--studio-gold)]">$0</span></li>
          </ul>
        </section>

        <section className="mx-auto max-w-5xl px-4 pb-14 sm:px-6" aria-labelledby="how-title">
          <h2 id="how-title" className="font-display text-3xl font-medium tracking-[-0.02em] sm:text-4xl">One ad department. Three jobs.</h2>
          <ol className="mt-6 grid gap-4 md:grid-cols-3">
            {OZZY_COPY.store.steps.map((s) => (
              <li key={s.n} className="rounded-xl border border-border p-5">
                <div className="flex items-center gap-3">
                  <p className="grid size-9 place-items-center rounded-full bg-[var(--studio-gold)] text-lg font-bold text-[#2a0f10]">{s.n}</p>
                  <p className="rounded-full border border-border px-2 py-0.5 font-mono text-xs uppercase tracking-[0.1em] text-foreground/80">{s.tag}</p>
                </div>
                <p className="mt-3 text-lg font-semibold">{s.title}</p>
                <p className="mt-1 text-base text-foreground/80">{s.text}</p>
              </li>
            ))}
          </ol>
          <p className="mt-4 text-base text-foreground/90">{OZZY_SPEND_LINE} {OZZY_OK_LINE}</p>
        </section>

        <section className="mx-auto max-w-4xl px-4 pb-14 text-center sm:px-6" aria-labelledby="film-title">
            <h2 id="film-title" className="font-display text-balance text-3xl font-medium tracking-[-0.02em] sm:text-4xl">Watch Ozzy run a store&apos;s ads</h2>
            <FilmShowcase className="mt-6" films={films("ozzy-runs-your-ads", "ozzy-approve-changes", "ozzy-ask-your-ads")} placement="free_ads_online" />
          </section>

        <section className="mx-auto max-w-4xl px-4 pb-14 sm:px-6" aria-labelledby="plans-title">
          <h2 id="plans-title" className="font-display text-3xl font-medium tracking-[-0.02em] sm:text-4xl">After your free ads</h2>
          <OzzyOffer className="mt-6" as="h3" deptHref={signup(planCheckoutPath(DIY_PLAN.key, false))} autopilotHref={signup(planCheckoutPath(HERO_PLAN.key, false))} freeHref="#start" firstMonth={{ state: "after_free_ads" }} freeFirst />
        </section>

        <section className="mx-auto max-w-3xl px-4 pb-14 sm:px-6" aria-labelledby="faq-title">
          <h2 id="faq-title" className="font-display text-3xl font-medium tracking-[-0.02em] sm:text-4xl">Questions</h2>
          <dl className="mt-6 space-y-6">
            {FAQ.map((f) => (
              <div key={f.q}><dt className="text-lg font-semibold">{f.q}</dt><dd className="mt-1 text-base text-foreground/80">{f.a}</dd></div>
            ))}
          </dl>
          <p className="mt-8 flex items-center gap-2 text-base text-foreground/90"><ShieldCheck className="size-5 shrink-0 text-[var(--studio-gold)]" aria-hidden />Free means free: no card, nothing to cancel.</p>
        </section>

        <section className="mx-auto flex max-w-3xl flex-col items-center px-4 pb-24 text-center sm:px-6" aria-labelledby="close-title">
          <h2 id="close-title" className="font-display text-3xl font-medium tracking-[-0.02em] sm:text-4xl">See your ads before you spend a cent</h2>
          <div id="start-bottom" className="mt-6 flex w-full justify-center"><Cta id="bottom" /></div>
          <p className="mt-6 text-base text-foreground/80">See our <Link href="/pricing" className="text-[var(--studio-gold)] underline-offset-4 hover:underline">plans</Link>. Selling on Shopify? Read <Link href="/integrations/shopify" className="text-[var(--studio-gold)] underline-offset-4 hover:underline">ads for Shopify stores</Link>.</p>
        </section>
      </main>
      <StudioFooter />
    </StudioRoot>
  );
}
