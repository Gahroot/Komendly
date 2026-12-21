// Small "Win a year of Ozzy" strip linking to /giveaway. Rendered only while entries are open (server clock), and hidden
// in the browser once they close (cached pages).
import Link from "next/link";
import { Gift } from "lucide-react";
import { ENTRY_CLOSES_AT, GIVEAWAY_NAME, isEntryOpen, PRIZE_ARV_CENTS, shortDay, usd } from "@/lib/ads/giveaway-config";
import { HideAfter } from "./hide-after";

export function GiveawayBanner({ className = "" }: { className?: string }) {
  if (!isEntryOpen(new Date())) return null;
  return (
    <HideAfter until={ENTRY_CLOSES_AT.toISOString()}>
      <div className={`px-4 ${className}`}>
      <Link href="/giveaway" className="mx-auto flex min-h-11 w-full max-w-3xl items-center justify-center gap-2 rounded-full border border-[var(--studio-gold)]/50 bg-[var(--studio-gold)]/10 px-4 py-2 text-center text-sm font-semibold text-foreground transition hover:bg-[var(--studio-gold)]/20 sm:text-base">
        <Gift aria-hidden className="size-4 shrink-0 text-[var(--studio-gold)]" />
        <span>{GIVEAWAY_NAME} (worth about {usd(PRIZE_ARV_CENTS)}). Free to enter until {shortDay(ENTRY_CLOSES_AT)}.</span>
      </Link>
      </div>
    </HideAfter>
  );
}
