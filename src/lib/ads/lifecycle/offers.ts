// First-month offers as the server sees them, for lifecycle emails. Pure + no package imports (the engine imports it):
// same rules as getAutopilotLaunchState (../autopilot-launch.ts) and getLaunchOfferState (../launch-offer.ts), which
// need the web Prisma client, fed from the candidate the lifecycle loader built (offer_extended included).
import { AUTOPILOT_LAUNCH, AUTOPILOT_ON_SALE, isLaunchOfferOpen, LAUNCH_QUARTER, launchOfferExpiresAt, withOfferExtension } from "../billing-config";
import type { LifecycleCandidate } from "./select";

export interface OfferWindow {
  open: boolean;
  expiresAt: Date | null;
}

/** Growth Autopilot $97 first month: finished free pack + 7 days (or a founder extension), once per workspace. Founding spots are checked by the caller. */
export function autopilotOfferFor(c: Pick<LifecycleCandidate, "trialCompletedAt" | "offerExtendedUntil" | "autopilotLaunchUsed">, now: Date): OfferWindow {
  const finishedAt = c.trialCompletedAt;
  const base = { open: isLaunchOfferOpen(finishedAt, now, AUTOPILOT_LAUNCH), expiresAt: launchOfferExpiresAt(finishedAt, AUTOPILOT_LAUNCH) };
  const ext = finishedAt ? withOfferExtension(base, c.offerExtendedUntil ?? null, now) : base;
  // Paused (AUTOPILOT_ON_SALE false, 1 Dec 2026): never open, so no email states the Autopilot first-month price.
  return { open: AUTOPILOT_ON_SALE && ext.open && !c.autopilotLaunchUsed, expiresAt: ext.expiresAt };
}

/** Ad Department $97 first month: 72h from the 3rd ready ad (offerReadyAt, else completion), or a founder extension. */
export function diyOfferFor(c: Pick<LifecycleCandidate, "offerReadyAt" | "trialCompletedAt" | "offerExtendedUntil">, now: Date): OfferWindow {
  const readyAt = c.offerReadyAt ?? c.trialCompletedAt;
  const base = { open: isLaunchOfferOpen(readyAt, now, LAUNCH_QUARTER), expiresAt: launchOfferExpiresAt(readyAt, LAUNCH_QUARTER) };
  return withOfferExtension(base, c.offerExtendedUntil ?? null, now);
}

const DEADLINE_FMT = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** A real deadline in words, Los Angeles time: "Sat, Dec 5, 3:00 pm PT". */
export function deadlineWords(d: Date): string {
  const parts = DEADLINE_FMT.format(d);
  return `${parts.replace(/\s?([AP])M$/, (_, x: string) => ` ${x.toLowerCase()}m`)} PT`;
}
