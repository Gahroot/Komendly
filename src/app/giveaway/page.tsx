// /giveaway: "Win a year of Ozzy running your ads" (founder approval 21 Dec 2026). Phone first, plain words.
// Cached for everyone (ISR, 60s): the phase (open / closed / drawn / over) comes from the server clock; what THIS
// visitor sees (entered, the runner-up $97 first month) comes from /api/ads/giveaway/viewer in GiveawayEntry.
// Every date and number: src/lib/ads/giveaway-config.ts.
import type { Metadata } from "next";
import Link from "next/link";
import { Check } from "lucide-react";
import { DeviceCookie } from "@/components/ads/device-cookie";
import { TrackOnMount } from "@/components/analytics/track-on-mount";
import { GiveawayCountdown } from "@/components/giveaway/giveaway-countdown";
import { GiveawayEntry } from "@/components/giveaway/giveaway-entry";
import { fraunces } from "@/components/studio/fonts";
import { StudioFooter } from "@/components/studio/studio-footer";
import { StudioNav } from "@/components/studio/studio-nav";
import { StudioRoot } from "@/components/studio/studio-spell";
import "@/components/studio/studio.css";
import {
  DRAW_AT, ENTRANT_FREE_ADS, ENTRY_CLOSES_AT, GIVEAWAY_NAME, giveawayPhase, PRIZE_ARV_CENTS, PRIZE_MONTHLY_CENTS, PRIZE_MONTHS, PRIZE_PLAN_NAME, RUNNER_UP_ENDS_AT, RUNNER_UP_FIRST_MONTH_CENTS, RUNNER_UP_THEN_CENTS,
  SPONSOR, shortDay, usd, whenWords,
} from "@/lib/ads/giveaway-config";
import { META_RELEASE } from "@/lib/ads/giveaway-rules";

export const revalidate = 60;

const DESCRIPTION = `One online store wins ${PRIZE_MONTHS} months of ${PRIZE_PLAN_NAME} (about ${usd(PRIZE_ARV_CENTS)}). Free to enter until ${shortDay(ENTRY_CLOSES_AT)}. No purchase necessary.`;

export const metadata: Metadata = {
  title: GIVEAWAY_NAME,
  description: DESCRIPTION,
  alternates: { canonical: "/giveaway" },
  openGraph: { title: GIVEAWAY_NAME, description: DESCRIPTION, url: "/giveaway" },
};

const PRIZE_LINES = [
  "Fresh ads made from your store every week, ready for you to post",
  "Ozzy Ad Coach: ask about any ad, he says what to keep and what to drop",
  "Edit any ad: words, colours, style and photo",
];

const STEPS = [
  { t: "Enter for free", d: "Your store link, one short answer and your email. One entry per person and per business." },
  { t: `Get your ${ENTRANT_FREE_ADS} free ads now`, d: "Ozzy makes them from your store, like for anyone who signs up." },
  { t: `Winner drawn ${shortDay(DRAW_AT)}`, d: `At random, ${whenWords(DRAW_AT, "short")}. We email the winner.` },
  { t: `Everyone else: ${usd(RUNNER_UP_FIRST_MONTH_CENTS)} first month`, d: `Every entrant who doesn't win can start ${PRIZE_PLAN_NAME} for ${usd(RUNNER_UP_FIRST_MONTH_CENTS)} for the first month (then ${usd(RUNNER_UP_THEN_CENTS)}/month) until ${shortDay(RUNNER_UP_ENDS_AT)}.` },
];

async function winnerLine(phase: string): Promise<{ drawn: boolean; publicName: string | null } | undefined> {
  if (phase !== "drawn" && phase !== "over") return undefined;
  const { giveawayWinnerPublic } = await import("@/lib/ads/giveaway-server");
  return giveawayWinnerPublic().catch(() => undefined);
}

export default async function GiveawayPage() {
  const phase = giveawayPhase(new Date());
  const winner = await winnerLine(phase);
  return (
    <StudioRoot className={`${fraunces.variable} min-h-screen bg-[#0c0820]`}>
      <DeviceCookie />
      <TrackOnMount event="landing_view" params={{ page: "giveaway" }} />
      <StudioNav signedIn={false} minimal />
      <main>
        <section className="mx-auto flex max-w-2xl flex-col items-center px-4 pb-10 pt-3 text-center sm:px-6 sm:pt-12" aria-labelledby="gw-title">
          <p className="inline-flex items-center gap-2 rounded-full border border-border px-4 py-1.5 text-sm font-semibold uppercase tracking-[0.1em] text-[var(--studio-gold)]">Giveaway for online stores</p>
          <h1 id="gw-title" className="font-display mt-3 text-balance text-[2.4rem] font-medium leading-[1.08] tracking-[-0.02em] sm:text-6xl">{GIVEAWAY_NAME}</h1>
          <p className="mt-3 max-w-xl text-pretty text-lg text-foreground/90 sm:text-xl">
            One store wins {PRIZE_MONTHS} months of {PRIZE_PLAN_NAME}, worth about {usd(PRIZE_ARV_CENTS)}. Ad spend not included. Free to enter.
          </p>
          {phase === "open" && <div className="mt-5"><GiveawayCountdown until={ENTRY_CLOSES_AT.toISOString()} label={`Entries close ${whenWords(ENTRY_CLOSES_AT, "short")}`} /></div>}
          <div className="mt-6 w-full"><GiveawayEntry phase={phase} winner={winner} /></div>
          <p className="mt-4 text-base font-semibold">No purchase necessary. Buying anything doesn&apos;t improve your chances.</p>
        </section>

        <section className="mx-auto max-w-2xl px-4 pb-12 sm:px-6" aria-labelledby="prize-title">
          <h2 id="prize-title" className="font-display text-3xl font-medium tracking-[-0.02em] sm:text-4xl">The prize</h2>
          <p className="mt-3 text-lg">{PRIZE_MONTHS} months of {PRIZE_PLAN_NAME} ({PRIZE_MONTHS} x {usd(PRIZE_MONTHLY_CENTS)}, about {usd(PRIZE_ARV_CENTS)}). One winner.</p>
          <ul className="mt-4 space-y-3">
            {PRIZE_LINES.map((l) => <li key={l} className="flex items-start gap-3 text-base"><Check aria-hidden className="mt-0.5 size-5 shrink-0 text-[var(--studio-gold)]" />{l}</li>)}
          </ul>
          <p className="mt-4 rounded-xl border border-border p-4 text-base"><strong>Ad spend not included.</strong> You pay Meta directly for your own Facebook and Instagram ads. No cash instead, can&apos;t be transferred, and you can cancel any time.</p>
        </section>

        <section className="mx-auto max-w-2xl px-4 pb-12 sm:px-6" aria-labelledby="how-title">
          <h2 id="how-title" className="font-display text-3xl font-medium tracking-[-0.02em] sm:text-4xl">How it works</h2>
          <ol className="mt-5 space-y-3">
            {STEPS.map((s, i) => (
              <li key={s.t} className="flex gap-3 rounded-xl border border-border p-4">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--studio-gold)] text-lg font-bold text-[#2a0f10]">{i + 1}</span>
                <div><p className="text-lg font-semibold">{s.t}</p><p className="mt-0.5 text-base text-foreground/80">{s.d}</p></div>
              </li>
            ))}
          </ol>
        </section>

        <section className="mx-auto max-w-2xl px-4 pb-20 text-base text-foreground/80 sm:px-6" aria-label="Sponsor and rules">
          <p>Sponsored by {SPONSOR.name}, {SPONSOR.role}. Open to legal US residents (50 states and DC), 18 or older, who run a business that sells online. Void where prohibited.</p>
          <p className="mt-2"><Link href="/giveaway/rules" className="font-semibold text-[var(--studio-gold)] underline underline-offset-4">Official Rules</Link> · <Link href="/privacy" className="underline underline-offset-4">Privacy</Link></p>
          <p className="mt-2 text-sm">{META_RELEASE}</p>
        </section>
      </main>
      <StudioFooter />
    </StudioRoot>
  );
}
