import { Check } from "lucide-react";
import { PUBLIC_OFFER } from "@/lib/ads/public-offer";
import { BizSwitch, HeroCopy, MadeFromLine } from "./biz-kind";
import { StudioParallax } from "./studio-parallax";
import { StudioSky } from "./studio-sky";
import { StudioUrlForm } from "./studio-url-form";

// "Ozzy runs your business's ads" (founder decision 23 Dec 2026: every business, Facebook, Instagram and Google), with a switch
// for stores and service businesses. Copy and the code it is checked against: OZZY_COPY in src/lib/ads/ozzy-offer.ts.

/** First screen: sky, headline, spell bar. Everything needed to convert is above the fold. */
export function StudioHero({ signedIn }: { signedIn: boolean }) {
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
          <span className="max-sm:hidden">Facebook · Instagram · Google · {PUBLIC_OFFER.freeAds} free ads</span>
        </p>
        <div className="studio-rise mt-5"><BizSwitch /></div>
        <HeroCopy />
        <div className="studio-rise mt-36 w-full max-w-2xl sm:mt-32" style={{ ["--rise-delay" as string]: "240ms" }}>
          <StudioUrlForm signedIn={signedIn} />
        </div>
        <ul className="mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
          {[`${PUBLIC_OFFER.freeAds} free ads, no card`, <MadeFromLine key="made" />, "Nothing goes live without your OK"].map((t, i) => (
            <li key={i} className="inline-flex items-center gap-1.5"><Check className="size-3.5 text-[var(--studio-gold)]" />{t}</li>
          ))}
        </ul>
        <p className="mt-4 text-sm text-muted-foreground"><a href="#plans" className="text-[var(--studio-gold)] underline underline-offset-4">See how Ozzy runs your ads and what it costs</a></p>
      </div>
    </section>
  );
}
