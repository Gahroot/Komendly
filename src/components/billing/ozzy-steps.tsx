// The three steps of "Ozzy runs your ads" (copy: src/lib/ads/ozzy-offer.ts), as a compact list for the pricing pages and
// /free-ads/online. Server-safe; no client code.
import { OZZY_SPEND_LINE, OZZY_STEPS } from "@/lib/ads/ozzy-offer";
import { cn } from "@/lib/utils";

export function OzzySteps({ className, heading = "How it works", headingId = "how-h" }: { className?: string; heading?: string; headingId?: string }) {
  return (
    <section aria-labelledby={headingId} className={className}>
      <h2 id={headingId} className="font-display text-2xl font-medium sm:text-3xl">{heading}</h2>
      <ol className="mt-4 grid gap-3 md:grid-cols-3">
        {OZZY_STEPS.map((s) => (
          <li key={s.n} className="glass rounded-2xl p-4 sm:p-5">
            <div className="flex items-center gap-3">
              <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--studio-gold)] text-sm font-bold text-[#2a0f10]">{s.n}</span>
              <span className={cn("rounded-full border border-border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.1em]", s.tag.startsWith("Free") ? "text-[var(--studio-gold)]" : "text-muted-foreground")}>{s.tag}</span>
            </div>
            <p className="mt-3 text-base font-semibold">{s.title}</p>
            <p className="mt-1 text-sm text-muted-foreground">{s.text}</p>
          </li>
        ))}
      </ol>
      <p className="mt-3 text-sm text-muted-foreground">{OZZY_SPEND_LINE}</p>
    </section>
  );
}
