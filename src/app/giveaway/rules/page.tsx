// TEMPLATE RULES, NOT LEGAL ADVICE: a lawyer should review these Official Rules before relying on them.
// /giveaway/rules: the Official Rules (text in src/lib/ads/giveaway-rules.ts, every value from giveaway-config.ts).
import type { Metadata } from "next";
import Link from "next/link";
import { fraunces } from "@/components/studio/fonts";
import { StudioFooter } from "@/components/studio/studio-footer";
import { StudioNav } from "@/components/studio/studio-nav";
import { StudioRoot } from "@/components/studio/studio-spell";
import "@/components/studio/studio.css";
import { giveawayRules, RULES_HEADLINE, RULES_TITLE } from "@/lib/ads/giveaway-rules";

const DESCRIPTION = "Official Rules for the Komendly giveaway: sponsor, who can enter, dates, the prize and its value, how the winner is drawn.";

export const metadata: Metadata = {
  title: RULES_TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/giveaway/rules" },
  openGraph: { title: RULES_TITLE, description: DESCRIPTION, url: "/giveaway/rules" },
};

export default function GiveawayRulesPage() {
  return (
    <StudioRoot className={`${fraunces.variable} min-h-screen bg-[#0c0820]`}>
      <StudioNav signedIn={false} minimal />
      <main className="mx-auto max-w-3xl px-4 pb-20 pt-6 sm:px-6 sm:pt-12">
        <p><Link href="/giveaway" className="inline-flex min-h-11 items-center text-base font-semibold text-[var(--studio-gold)] underline-offset-4 hover:underline">Back to the giveaway</Link></p>
        <h1 className="font-display mt-2 text-balance text-3xl font-medium leading-tight tracking-[-0.02em] sm:text-5xl">{RULES_TITLE}</h1>
        <p className="mt-5 rounded-xl border border-[var(--studio-gold)]/50 bg-[var(--studio-gold)]/10 p-4 text-base font-semibold leading-relaxed">{RULES_HEADLINE}</p>
        <div className="mt-8 space-y-8">
          {giveawayRules().map((s) => (
            <section key={s.title} aria-label={s.title}>
              <h2 className="text-xl font-semibold">{s.title}</h2>
              {s.paragraphs.map((p) => <p key={p} className="mt-2 text-base leading-relaxed text-foreground/90">{p}</p>)}
            </section>
          ))}
        </div>
        <p className="mt-10 text-base text-foreground/80">Privacy Policy: <Link href="/privacy" className="text-[var(--studio-gold)] underline underline-offset-4">komendly.com/privacy</Link></p>
      </main>
      <StudioFooter />
    </StudioRoot>
  );
}
