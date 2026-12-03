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
import { UNLOCK_PACK } from "@/lib/ads/billing-config";
import { FREE_TRIAL_ADS } from "@/lib/ads/bonus-access";

// Cold-traffic landing page for people who sell online (stores, coaches, course creators, creators): the always-on Meta
// campaign from Dec 2026 points here. Same free pack, form and no-card terms as /free-ads; only the words change.
// Static on purpose (publicly cacheable); first touch is stored by the middleware. Phone first, one field, plain words.
export const metadata: Metadata = {
  title: `Free ads for your online store, course or coaching`,
  description: `Paste your store or sales page. Get ${FREE_TRIAL_ADS} ready-to-run Facebook and Instagram ads free. No card.`,
  alternates: { canonical: "/free-ads/online" },
  openGraph: { title: "Free ads for your online store, course or coaching", description: `${FREE_TRIAL_ADS} ready-to-run ads from your store or sales page. Free, no card.`, url: "/free-ads/online" },
};

const ONLINE_HERO = {
  badge: "For online stores, coaches and creators",
  headline: `Fresh ads for what you sell online. See ${FREE_TRIAL_ADS} free.`,
  sub: "Paste your store, sales page or website. Ozzy makes ready-to-post Facebook and Instagram ads with your logo, colors and words. Like them? He can make fresh ones every week for you to post.",
};

const STACK = [
  { what: `${FREE_TRIAL_ADS} ready-to-post ads, free`, worth: "Made from your own store or sales page" },
  { what: "The words for every ad", worth: "Headlines and text written from what you sell" },
  { what: "Your logo and colors", worth: "Every ad looks like your brand, not a template" },
  { what: "The rest of the pack, with an animated video ad", worth: `Unlock it once for $${UNLOCK_PACK.priceCents / 100}, if you want it` },
];

const STEPS = [
  { n: "1", t: "Paste your link", d: "Your store, your sales page or your website. Only the address." },
  { n: "2", t: "Check what we found", d: "We pull what you sell and who it's for from your page. Fix anything you like." },
  { n: "3", t: "Download your ads", d: "Your ads show up one by one as they're made. We email you when they're all ready." },
];

const FAQ = [
  { q: "Is it free?", a: `Yes. Your ${FREE_TRIAL_ADS} free ads need no card. You pay only if you want the rest of the pack ($${UNLOCK_PACK.priceCents / 100} once) or a plan.` },
  { q: "Does it work for a Shopify store, a course or coaching?", a: "Yes. Paste the page where people buy from you. If we can't read it, you can describe what you sell in a few words instead." },
  { q: "Do I need to be good with computers?", a: "No. If you can paste a link, you can do this. We do the design and the writing." },
  { q: "Where can I run the ads?", a: "Facebook, Instagram, or anywhere you post. They're yours to use." },
  { q: "What if I upgrade and don't like it?", a: "Paid plans come with a 30-day money-back guarantee on your first payment. Ask and we refund it." },
];

const TRUST = ["No card needed", "One free pack per business"];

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
          <h2 id="how-title" className="font-display text-3xl font-medium tracking-[-0.02em] sm:text-4xl">How it works</h2>
          <ol className="mt-6 grid gap-4 md:grid-cols-3">
            {STEPS.map((s) => (
              <li key={s.n} className="rounded-xl border border-border p-5">
                <p className="grid size-9 place-items-center rounded-full bg-[var(--studio-gold)] text-lg font-bold text-[#2a0f10]">{s.n}</p>
                <p className="mt-3 text-lg font-semibold">{s.t}</p>
                <p className="mt-1 text-base text-foreground/80">{s.d}</p>
              </li>
            ))}
          </ol>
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
