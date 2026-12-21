// In-app note for giveaway entrants (dashboard + pack page): "You're entered. Winner drawn 2 Jan." until the draw.
// Server component; renders nothing for non-entrants, after the draw, or if the lookup fails.
import Link from "next/link";
import { Gift } from "lucide-react";
import { DRAW_AT, giveawayPhase, shortDay } from "@/lib/ads/giveaway-config";
import { prisma } from "@/lib/prisma";

export async function GiveawayEnteredNote({ userId, className = "" }: { userId: string; className?: string }) {
  const phase = giveawayPhase(new Date());
  if (phase !== "open" && phase !== "closed") return null;
  const entry = await prisma.adsEvent.findFirst({ where: { name: "giveaway_entered", userId }, select: { id: true } }).catch(() => null);
  if (!entry) return null;
  return (
    <p role="status" className={`flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-[var(--studio-gold,#ffcf4a)]/40 bg-[var(--studio-gold,#ffcf4a)]/10 px-4 py-3 text-base ${className}`}>
      <Gift aria-hidden className="size-5 shrink-0 text-[var(--studio-gold,#ffcf4a)]" />
      <span className="font-semibold">You&apos;re entered. Winner drawn {shortDay(DRAW_AT)}.</span>
      <Link href="/giveaway" className="underline underline-offset-4">Details</Link>
    </p>
  );
}
