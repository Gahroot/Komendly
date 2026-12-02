import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Check } from "lucide-react";
import { TemplateAdCard } from "@/components/ad-examples/playbook-parts";
import { DeviceCookie } from "@/components/ads/device-cookie";
import { NicheAdvice, NicheDataBlock, NicheFaqBlock, NicheHowMade, NicheIntro, NicheRealAds } from "@/components/ads/free-ads-niche-blocks";
import { FreeAdsUrlForm } from "@/components/ads/free-ads-url-form";
import { TradeCookie } from "@/components/ads/trade-cookie";
import { TrackOnMount } from "@/components/analytics/track-on-mount";
import { JsonLd } from "@/components/json-ld";
import { fraunces } from "@/components/studio/fonts";
import { StudioFooter } from "@/components/studio/studio-footer";
import { StudioNav } from "@/components/studio/studio-nav";
import { StudioRoot } from "@/components/studio/studio-spell";
import "@/components/studio/studio.css";
import { FREE_TRIAL_ADS } from "@/lib/ads/bonus-access";
import type { AdlibReport } from "@/lib/growth/adlib-report";
import adlibSnapshot from "@/lib/growth/adlib-report-data.json";
import { GENERATED_TRADE_SLUGS } from "@/lib/growth/free-ads-trades";
import { nicheData, nicheDescription, nicheFaq, nichePage, nichePath, nicheTitle } from "@/lib/growth/free-ads-niche";
import { tradePage } from "@/lib/growth/trade-playbooks";
import { breadcrumbJsonLd, faqJsonLd, graph } from "@/lib/seo/jsonld";
import { absoluteUrl } from "@/lib/site";

// Generated trade landing pages for the Free Ad Pack (/free-ads/plumbers, /dentists, ...). Same pack, form and no-card
// terms as /free-ads; the words (free-ads-niche.ts) and the Ad Library data change per trade. /free-ads/roofers keeps its
// own hand-written page (static segments win over this dynamic one). Static: only listed trades exist, the rest 404.
// Data = the committed Ad Library snapshot (dated), so the page needs no database at build or request time.
export const dynamicParams = false;
export function generateStaticParams() {
  return GENERATED_TRADE_SLUGS.map((trade) => ({ trade }));
}

const REPORT = adlibSnapshot as unknown as AdlibReport;

export async function generateMetadata({ params }: { params: Promise<{ trade: string }> }): Promise<Metadata> {
  const p = nichePage((await params).trade);
  if (!p) return {};
  const path = nichePath(p.slug);
  return {
    title: nicheTitle(p),
    description: nicheDescription(p),
    alternates: { canonical: path },
    openGraph: { title: p.headline, description: `${FREE_TRIAL_ADS} Facebook ads made from your website. Free, no card.`, url: path },
  };
}

const STEPS = [
  { n: "1", t: "Paste your website", d: "Only the address. No forms, no design files." },
  { n: "2", t: "Check what we found", d: "We pull your services, your area and what customers care about from your site. Fix anything in seconds." },
  { n: "3", t: "Download your ads", d: "Your ads show up one by one as they're made. We email you when they're all ready." },
];
const TRUST = ["No card needed", "Ready in minutes", "One free pack per business"];

export default async function FreeAdsTradePage({ params }: { params: Promise<{ trade: string }> }) {
  const slug = (await params).trade;
  const page = nichePage(slug);
  if (!page || !GENERATED_TRADE_SLUGS.includes(slug)) notFound();
  const data = nicheData(REPORT, slug);
  const examples = page.examples ? (tradePage(page.examples)?.examples ?? []) : [];
  const faq = nicheFaq(page);
  const path = nichePath(slug);
  const cta = `Get my ${FREE_TRIAL_ADS} free ads`;
  return (
    <StudioRoot className={`${fraunces.variable} min-h-screen bg-[#0c0820]`}>
      <JsonLd data={graph(breadcrumbJsonLd([{ name: "Home", path: "/" }, { name: "Free ads", path: "/free-ads" }, { name: page.who.charAt(0).toUpperCase() + page.who.slice(1), path }]), faqJsonLd(faq, absoluteUrl(path)))} />
      <DeviceCookie />
      {page.industry && <TradeCookie trade={page.industry} />}
      <TrackOnMount event="landing_view" params={{ page: "free_ads_trade", trade: slug }} />
      <StudioNav signedIn={false} minimal />
      <main>
        <section className="mx-auto flex max-w-3xl flex-col items-center px-4 pb-14 pt-3 text-center sm:px-6 sm:pt-14" aria-labelledby="offer-title">
          <p className="inline-flex items-center gap-2 rounded-full border border-border px-4 py-1.5 text-sm font-semibold uppercase tracking-[0.1em] text-[var(--studio-gold)]">For {page.who}</p>
          <h1 id="offer-title" className="font-display mt-3 text-balance text-[2.4rem] font-medium leading-[1.08] tracking-[-0.02em] sm:text-6xl">{page.headline}</h1>
          <p className="mt-3 max-w-xl text-pretty text-lg text-foreground/90 sm:text-xl">
            Paste your website. Get {FREE_TRIAL_ADS} ready-to-run ads for {page.services.join(", ")} and more. Ready in a few minutes. Free, no card.
          </p>
          <div id="start" className="mt-5 flex w-full justify-center">
            <div className="w-full max-w-2xl">
              <FreeAdsUrlForm id="hero" cta={cta} trade={slug} />
              <ul className="mt-1 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-base text-foreground/90">
                {TRUST.map((t) => (<li key={t} className="inline-flex items-center gap-1.5"><Check aria-hidden className="size-4 text-[var(--studio-gold)]" />{t}</li>))}
              </ul>
            </div>
          </div>
          <NicheIntro page={page} />
        </section>
        <NicheDataBlock data={data} />
        <NicheRealAds data={data} who={page.who} />
        {examples.length > 0 && (
          <section className="mx-auto max-w-5xl px-4 pb-14 sm:px-6" aria-labelledby="examples-title">
            <h2 id="examples-title" className="font-display text-3xl font-medium tracking-[-0.02em] sm:text-4xl">The kind of ads Ozzy writes</h2>
            <p className="mt-2 text-lg text-foreground/90">These are templates, not real companies. We make yours from your own website, with your name, services and town.</p>
            <ul className="mt-6 grid gap-4 md:grid-cols-3">{examples.map((a) => <TemplateAdCard key={a.business} ad={a} />)}</ul>
          </section>
        )}
        <NicheAdvice page={page} />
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
        <NicheFaqBlock faq={faq} />
        <NicheHowMade page={page} data={data} />
        <section className="mx-auto flex max-w-3xl flex-col items-center px-4 pb-24 text-center sm:px-6" aria-labelledby="close-title">
          <h2 id="close-title" className="font-display text-3xl font-medium tracking-[-0.02em] sm:text-4xl">See your ads before you spend a cent</h2>
          <div id="start-bottom" className="mt-6 w-full max-w-2xl"><FreeAdsUrlForm id="bottom" cta={cta} trade={slug} /></div>
          <p className="mt-4 text-base text-foreground/80">See our <Link href="/pricing" className="text-[var(--studio-gold)] underline-offset-4 hover:underline">plans</Link>.</p>
        </section>
      </main>
      <StudioFooter />
    </StudioRoot>
  );
}
