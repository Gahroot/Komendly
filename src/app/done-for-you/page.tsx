// /done-for-you: Nolan makes and runs the client's ads himself. Unlisted on purpose (noindex, linked from nowhere) until the
// first clients are running. Every number: src/lib/managed/offer.ts. Written in Nolan's voice; no result is promised.
import type { Metadata } from "next";
import Link from "next/link";
import { TrackOnMount } from "@/components/analytics/track-on-mount";
import { fraunces } from "@/components/studio/fonts";
import { StudioFooter } from "@/components/studio/studio-footer";
import { StudioNav } from "@/components/studio/studio-nav";
import { StudioRoot } from "@/components/studio/studio-spell";
import "@/components/studio/studio.css";
import { MANAGED_COMMIT_MONTHS, MANAGED_MIN_SPEND_USD, MANAGED_MONTHLY_USD, MANAGED_RECOMMENDED_SPEND_USD, MANAGED_SETUP_USD, NEW_YEAR_SPOTS, newYearOpen, usd } from "@/lib/managed/offer";
import { RequestForm } from "./_components/request-form";

const TITLE = "I'll make and run your ads for you";
const DESCRIPTION = "Nolan, founder of Komendly, writes, edits, makes and runs your ads. For businesses that want it done for them.";
export const metadata: Metadata = { title: TITLE, description: DESCRIPTION, alternates: { canonical: "/done-for-you" }, robots: { index: false, follow: false }, openGraph: { title: TITLE, description: DESCRIPTION, url: "/done-for-you" } };

/** Hourly, so the New Year's offer leaves the page on time. */
export const revalidate = 3600;

const WORK = [
  { t: "Plan", d: "We pick what to sell, who to show it to and what the ads should say." },
  { t: "Script and film", d: "I write the scripts and coach you through filming on your phone." },
  { t: "Edit and design", d: "Send me your clips. I turn them into finished video ads, and I make the still and animated ads too." },
  { t: "Run", d: "I set up and run your ads on Facebook, Instagram and any other platform that fits, in your own accounts." },
  { t: "Fix, every week", d: "I stop the ads that lose, put new ones up and tell you in plain words what happened." },
];

const h2 = "font-display text-balance text-3xl font-medium tracking-[-0.02em] sm:text-4xl";

export default function DoneForYouPage() {
  const newYear = newYearOpen(new Date());
  return (
    <StudioRoot className={`${fraunces.variable} min-h-screen`}>
      <TrackOnMount event="landing_view" params={{ page: "done-for-you" }} />
      <StudioNav signedIn={false} minimal />
      <main className="mx-auto max-w-3xl px-4 pb-20 sm:px-6">
        <section className="pb-14 pt-8 sm:pt-16" aria-labelledby="dfy-title">
          <h1 id="dfy-title" className="font-display text-balance text-[2.6rem] font-medium leading-[1.06] tracking-[-0.02em] sm:text-6xl">{TITLE}</h1>
          <p className="mt-5 max-w-2xl text-pretty text-lg text-foreground/90 sm:text-xl">I&apos;m Nolan, founder of Komendly. You run the business. I write the scripts, edit the videos, make the ads and look after them every week.</p>
          <a href="#call" className="spellbar__cta mt-7 inline-flex h-14 items-center rounded-2xl px-7 text-lg font-semibold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--studio-gold)]">Ask Nolan for a call</a>
        </section>

        <section className="pb-14" aria-labelledby="work-title">
          <h2 id="work-title" className={h2}>What I do for you</h2>
          <dl className="mt-6 divide-y divide-border border-y border-border">
            {WORK.map((w) => (
              <div key={w.t} className="grid gap-1 py-5 sm:grid-cols-[11rem_1fr] sm:gap-6">
                <dt className="text-xl font-semibold text-[var(--studio-gold)]">{w.t}</dt>
                <dd className="text-lg text-foreground/90">{w.d}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="pb-14" aria-labelledby="price-title">
          <h2 id="price-title" className={h2}>What it costs</h2>
          <p className="mt-5"><span className="font-display text-5xl font-medium tracking-[-0.02em] sm:text-6xl">{usd(MANAGED_MONTHLY_USD)}</span> <span className="text-xl">a month</span></p>
          <ul className="mt-5 list-disc space-y-3 pl-5 text-lg text-foreground/90">
            <li><strong>Ad spend is separate.</strong> You pay Facebook and the other platforms directly, from {usd(MANAGED_MIN_SPEND_USD)} a month. I recommend {usd(MANAGED_RECOMMENDED_SPEND_USD)}. You set the limit.</li>
            <li><strong>Start with {MANAGED_COMMIT_MONTHS} months and there&apos;s no setup fee.</strong> It only comes due if you stop before then.</li>
            <li><strong>Want to go month to month?</strong> There&apos;s a one-time {usd(MANAGED_SETUP_USD)} setup fee.</li>
            <li><strong>You keep it all.</strong> The ad accounts and the finished ads are yours.</li>
          </ul>
          <p className="mt-6 text-lg text-foreground/90">No honest person can promise you sales from ads, so I don&apos;t. If I don&apos;t think ads fit your business yet, I&apos;ll tell you on the call.</p>
        </section>

        {newYear && (
          <section className="pb-14" aria-labelledby="ny-title">
            <h2 id="ny-title" className={h2}>Start by January 15</h2>
            <p className="mt-4 text-lg text-foreground/90">I&apos;m taking {NEW_YEAR_SPOTS === 1 ? "one new client" : `${NEW_YEAR_SPOTS} new clients`} for the New Year. Start with {MANAGED_COMMIT_MONTHS} months and you also get:</p>
            <ul className="mt-5 list-disc space-y-3 pl-5 text-lg text-foreground/90">
              <li><strong>A landing page, made for you.</strong> I build or fix the page your ads send people to.</li>
              <li><strong>A free way out.</strong> In your first 30 days I launch your ads, add new ones every week and send you a weekly report. If I don&apos;t, you can leave and pay no setup fee.</li>
            </ul>
            <p className="mt-5 text-base text-foreground/80">The 30 days start once I have your account access, your footage or photos, and a payment method for your ads. You&apos;ll need to approve ads within 2 business days.</p>
          </section>
        )}

        <section id="call" className="scroll-mt-24 pb-14" aria-labelledby="call-title">
          <h2 id="call-title" className={h2}>Tell me about your business</h2>
          <div className="mt-6"><RequestForm /></div>
        </section>

        <p className="border-t border-border pt-6 text-lg text-foreground/90">Rather run them yourself? <Link href="/pricing" className="font-semibold text-[var(--studio-gold)] underline underline-offset-4">Ozzy makes the ads and you run them</Link>, for much less.</p>
      </main>
      <StudioFooter />
    </StudioRoot>
  );
}
