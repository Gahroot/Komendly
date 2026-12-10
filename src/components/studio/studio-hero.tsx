import Link from "next/link";
import { Check } from "lucide-react";
import { AUTOPILOT_SELLING, PUBLIC_OFFER } from "@/lib/ads/public-offer";
import { DIY_HEADLINE, DIY_HEADLINE_EM } from "@/lib/ads/dream-copy";
import { StudioParallax } from "./studio-parallax";
import { StudioSky } from "./studio-sky";
import { StudioUrlForm } from "./studio-url-form";

// Control: done for you (Growth Autopilot) only while it is on sale; otherwise Ozzy Ad Department (you post the ads).
const CONTROL = AUTOPILOT_SELLING
  ? {
    title: (
      <>Local businesses: get a steady flow of <em className="not-italic text-[var(--studio-gold)]">customers asking for quotes</em> while we run your Facebook ads</>
    ),
    sub: "For roofers, plumbers, HVAC pros, cleaners and other local businesses. Paste your website and see 10 free ads in your own logo and colors. Then we run them on Facebook and Instagram and email you the leads. You set one budget and read one email a week.",
  }
  : {
    title: (
      <>{DIY_HEADLINE.split(DIY_HEADLINE_EM)[0]}<em className="not-italic text-[var(--studio-gold)]">{DIY_HEADLINE_EM}</em>{DIY_HEADLINE.split(DIY_HEADLINE_EM)[1]}</>
    ),
    sub: "Your AI ad department, for Shopify stores and other online shops. Paste your store link and see 10 free ads in your own logo and colors, plus a free account audit. Then Ozzy makes fresh ones every week and coaches you on what's working. You approve and post.",
  };

const COPY = {
  control: CONTROL,
  companion: {
    title: (
      <>Meet Ozzy, the wizard who turns your website into <em className="italic text-[var(--studio-gold)]">ads that sell</em></>
    ),
    sub: "Paste your link and your little ad wizard gets to work. He finds your audience, offer, customer pains and brand kit. Then he makes on-brand ads for every stage of awareness.",
  },
} as const;

/** First screen: sky, headline, spell bar. Everything needed to convert is above the fold. */
export function StudioHero({ signedIn, variant, offer = null }: { signedIn: boolean; variant: string; offer?: Record<string, string> | null }) {
  const base = variant === "companion" ? COPY.companion : COPY.control;
  // Offer experiment (src/lib/offer-intel): pre-approved, linted copy only; null = control.
  const copy = { title: offer?.headline ?? base.title, sub: offer?.sub ?? base.sub };
  return (
    <section className="relative isolate min-h-[100svh] overflow-hidden pb-40 sm:pb-48" aria-labelledby="hero-title">
      <StudioParallax className="absolute inset-0">
        <StudioSky />
        <div className="studio-beam" aria-hidden />
        <div className="studio-grain" aria-hidden />
      </StudioParallax>
      <div className="relative z-10 mx-auto flex max-w-3xl flex-col items-center px-4 pt-24 text-center sm:px-6 sm:pt-32">
        <p className="studio-rise inline-flex items-center gap-2 rounded-full border border-border bg-[oklch(0.2_0.07_295/0.6)] px-3.5 py-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)] backdrop-blur">
          <span className="sm:hidden">{PUBLIC_OFFER.freeAds} free ads · no card</span>
          <span className="max-sm:hidden">Free: {PUBLIC_OFFER.freeAds} ads from your website · no card</span>
        </p>
        <h1 id="hero-title" className="studio-rise font-display mt-5 text-balance text-[2.6rem] font-medium leading-[1.02] tracking-[-0.025em] sm:text-6xl md:text-7xl" style={{ ["--rise-delay" as string]: "80ms" }}>
          {copy.title}
        </h1>
        <p className="studio-rise mt-5 max-w-xl text-pretty text-base text-muted-foreground sm:text-lg" style={{ ["--rise-delay" as string]: "160ms" }}>
          {copy.sub}
        </p>
        <div className="studio-rise mt-36 w-full max-w-2xl sm:mt-32" style={{ ["--rise-delay" as string]: "240ms" }}>
          <StudioUrlForm signedIn={signedIn} />
        </div>
        <ul className="mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
          {[`${PUBLIC_OFFER.freeAds} free ads, no card`, "4:5, 1:1 and 9:16", "PNG + MP4 export"].map((t) => (
            <li key={t} className="inline-flex items-center gap-1.5"><Check className="size-3.5 text-[var(--studio-gold)]" />{t}</li>
          ))}
        </ul>
        {!AUTOPILOT_SELLING && <p className="mt-4 text-sm text-muted-foreground">Selling online? <Link href="/free-ads/online" className="text-[var(--studio-gold)] underline underline-offset-4">Make ads from your store URL</Link>.</p>}
      </div>
    </section>
  );
}
