import { Check } from "lucide-react";
import { PUBLIC_OFFER } from "@/lib/ads/public-offer";
import { OZZY_HEADLINE, OZZY_HEADLINE_EM, OZZY_SUB } from "@/lib/ads/ozzy-offer";
import { StudioParallax } from "./studio-parallax";
import { StudioSky } from "./studio-sky";
import { StudioUrlForm } from "./studio-url-form";

// The one main offer (founder decision 21 Dec 2026): "Ozzy runs your store's Facebook and Instagram ads". Copy and the
// code it is checked against: src/lib/ads/ozzy-offer.ts. The old home_hero / offer-intel headline tests are retired here.
const [BEFORE, AFTER] = OZZY_HEADLINE.split(OZZY_HEADLINE_EM);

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
          <span className="max-sm:hidden">For online stores · {PUBLIC_OFFER.freeAds} free ads · no card</span>
        </p>
        <h1 id="hero-title" className="studio-rise font-display mt-5 text-balance text-[2.6rem] font-medium leading-[1.02] tracking-[-0.025em] sm:text-6xl md:text-7xl" style={{ ["--rise-delay" as string]: "80ms" }}>
          {BEFORE}<em className="not-italic text-[var(--studio-gold)]">{OZZY_HEADLINE_EM}</em>{AFTER}
        </h1>
        <p className="studio-rise mt-5 max-w-xl text-pretty text-base text-muted-foreground sm:text-lg" style={{ ["--rise-delay" as string]: "160ms" }}>
          {OZZY_SUB}
        </p>
        <div className="studio-rise mt-36 w-full max-w-2xl sm:mt-32" style={{ ["--rise-delay" as string]: "240ms" }}>
          <StudioUrlForm signedIn={signedIn} />
        </div>
        <ul className="mt-4 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
          {[`${PUBLIC_OFFER.freeAds} free ads, no card`, "Made from your own store", "Nothing goes live without your OK"].map((t) => (
            <li key={t} className="inline-flex items-center gap-1.5"><Check className="size-3.5 text-[var(--studio-gold)]" />{t}</li>
          ))}
        </ul>
        <p className="mt-4 text-sm text-muted-foreground"><a href="#plans" className="text-[var(--studio-gold)] underline underline-offset-4">See how Ozzy runs your ads and what it costs</a></p>
      </div>
    </section>
  );
}
