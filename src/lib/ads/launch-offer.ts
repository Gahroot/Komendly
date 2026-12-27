// Server-side eligibility for the Launch Quarter offer. Single source of truth for the window: it opens when the
// trial run has LAUNCH_OFFER_MIN_READY ready ads (or finishes, if sooner) and stays open 72h. Derived, never stored.
import { prisma } from "@/lib/prisma";
import { isLaunchOfferOpen, LAUNCH_QUARTER, launchOfferExpiresAt, launchOfferReadyAt, withOfferExtension } from "./billing-config";
import { parseBonus, PREVIEW_RATIO } from "./bonus-access";
import { GIVEAWAY_EVENTS, isRunnerUpWindow } from "./giveaway-config";
import { runnerUpOfferUntil } from "./giveaway";

export interface LaunchOfferState {
  open: boolean;
  expiresAt: Date | null;
}

/** When the workspace's first trial run reached the offer threshold; null if not yet. */
export async function getLaunchOfferReadyAt(workspaceId: string): Promise<Date | null> {
  const trials = await prisma.adRun.findMany({
    where: { workspaceId, isTrial: true },
    orderBy: { createdAt: "asc" },
    select: {
      completedAt: true,
      ads: { where: { status: "ready" }, select: { visualBrief: true, assets: { where: { ratio: { not: PREVIEW_RATIO } }, orderBy: { createdAt: "asc" }, take: 1, select: { createdAt: true } } } },
    },
  });
  let earliest: Date | null = null;
  for (const t of trials) {
    const times = t.ads.filter((a) => !parseBonus(a.visualBrief)).flatMap((a) => (a.assets[0] ? [a.assets[0].createdAt] : []));
    const at = launchOfferReadyAt(times, t.completedAt);
    if (at && (!earliest || at < earliest)) earliest = at;
  }
  return earliest;
}

export async function getLaunchOfferState(workspaceId: string, now: Date = new Date()): Promise<LaunchOfferState> {
  const [readyAt, extUntil, giveawayUntil] = await Promise.all([
    getLaunchOfferReadyAt(workspaceId),
    getOfferExtensionUntil(workspaceId),
    getGiveawayOfferUntil(workspaceId, now),
  ]);
  const base = { open: isLaunchOfferOpen(readyAt, now, LAUNCH_QUARTER), expiresAt: launchOfferExpiresAt(readyAt, LAUNCH_QUARTER) };
  const extended = withOfferExtension(base, extUntil, now);
  // Giveaway runner-up offer: every entrant who wasn't drawn can buy the same $97 first month from the draw until the deadline.
  return withOfferExtension(extended, giveawayUntil, now);
}

/** Giveaway runner-up window for this workspace (src/lib/ads/giveaway-config.ts); null outside it or when not entered / drawn. */
export async function getGiveawayOfferUntil(workspaceId: string, now: Date = new Date()): Promise<Date | null> {
  if (!isRunnerUpWindow(now)) return null;
  const [entered, won] = await Promise.all([
    prisma.adsEvent.findFirst({ where: { workspaceId, name: GIVEAWAY_EVENTS.entered }, select: { id: true } }),
    prisma.adsEvent.findFirst({ where: { workspaceId, name: GIVEAWAY_EVENTS.winner }, select: { id: true } }),
  ]);
  return runnerUpOfferUntil({ entered: Boolean(entered), drawnWinner: Boolean(won) }, now);
}

/** Latest founder extension of the launch offer (AdsEvent offer_extended, props.until ISO). */
export async function getOfferExtensionUntil(workspaceId: string): Promise<Date | null> {
  const ev = await prisma.adsEvent.findFirst({ where: { workspaceId, name: "offer_extended" }, orderBy: { createdAt: "desc" }, select: { props: true } });
  const until = (ev?.props as { until?: unknown } | null)?.until;
  const d = typeof until === "string" ? new Date(until) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
}
