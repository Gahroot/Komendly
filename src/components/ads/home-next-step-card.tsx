import Link from "next/link";
import type { NextAction } from "@/lib/customer-intel/next-action";

/**
 * The ONE "do this next" card at the top of the signed-in home. One sentence, one gold button.
 * Computed on the server (no flag): see homeNextStep in src/lib/customer-intel/next-action.ts.
 */
export function HomeNextStepCard({ action }: { action: NextAction }) {
  return (
    <section aria-labelledby="home-next-title" data-next-step={action.id} className="rounded-2xl border border-[var(--studio-gold)]/40 bg-card p-5 text-left">
      <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">Your next step</p>
      <h2 id="home-next-title" className="font-display mt-1.5 text-balance text-2xl font-medium leading-tight tracking-[-0.02em]">{action.title}</h2>
      <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{action.body}</p>
      <Link href={action.href} className="spellbar__cta mt-4 inline-flex h-12 w-full items-center justify-center rounded-2xl px-6 text-base font-semibold sm:w-auto">{action.cta}</Link>
    </section>
  );
}
