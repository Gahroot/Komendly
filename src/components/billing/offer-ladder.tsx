// "Pick how much you hand to Ozzy": the four tiers by delegated responsibility, one sentence each (Hormozi $100M Offers:
// a menu a buyer can repeat; $100M Money Models: the Autopilot $497 is a visible ANCHOR, not a buy button while paused).
// Facts come from OFFER_LADDER (public-offer.ts). Server component; the waitlist button is the only client piece.
import { Check } from "lucide-react";
import { AUTOPILOT_WAITLIST_NOTE, LADDER_HEADING, OFFER_LADDER } from "@/lib/ads/public-offer";
import { AutopilotWaitlistButton } from "./autopilot-waitlist";
import { cn } from "@/lib/utils";

export function OfferLadder({ className }: { className?: string }) {
  return (
    <section id="ladder" aria-labelledby="ladder-h" className={cn("mt-14", className)}>
      <h2 id="ladder-h" className="font-display text-2xl font-medium">{LADDER_HEADING}</h2>
      <p className="mt-1 text-sm text-muted-foreground">More hands-off costs more. Each step says who does the work.</p>
      <ol className="mt-5 space-y-3">
        {OFFER_LADDER.map((t) => (
          <li key={t.key} data-ladder-tier={t.key} data-ladder-status={t.status} className={cn("glass rounded-2xl p-4", t.status === "waitlist" && "border border-dashed border-border opacity-95")}>
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-display text-lg font-medium">{t.name}</span>
              <span className="font-semibold tabular-nums">{t.priceLabel}</span>
              {t.status === "waitlist" ? <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">Waitlist · not open yet</span> : null}
            </p>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs uppercase tracking-[0.08em] text-[var(--studio-gold)]"><Check aria-hidden className="size-3.5" />{t.doer}</p>
            <p className="mt-1.5 text-sm text-muted-foreground">{t.oneLine}</p>
            {t.status === "waitlist" ? (
              <>
                <p className="mt-2 text-sm text-muted-foreground">{AUTOPILOT_WAITLIST_NOTE}</p>
                <AutopilotWaitlistButton />
              </>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
