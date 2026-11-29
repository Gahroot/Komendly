// cyber_week_last_day: one-time "Cyber Week ends tonight" email from Nolan (owner-approved copy, 29 Nov 2026), sent by
// the engine on Fri 4 Dec 2026 12:00-18:00 America/Los_Angeles to unpaid ads users who signed up on or after 1 Oct 2026.
// Fixed plain text (never the AI copywriter), no tracked links, Reply-To Nolan. Pure + no package imports (the engine
// imports it; ../bfcm.ts is in engine/Dockerfile's COPY lines). Rules: no promised results, no invented numbers (all
// prices/credits come from bfcm.ts), never "email verification required", never a claim of instant Meta publishing.
import { BFCM_ENDS_AT, BFCM_UNLOCK_LINE, isBfcmActive } from "../bfcm";
import type { LifecycleCandidate } from "./select";

export const CYBER_WEEK_KIND = "cyber_week_last_day" as const;

/** Fri 4 Dec 2026 12:00-18:00 PST (UTC-8). `until` is exclusive. Only users created on/after 1 Oct 2026 00:00 PDT (UTC-7). */
export const CYBER_WEEK_LAST_DAY = {
  from: new Date("2026-12-04T20:00:00.000Z"),
  until: new Date("2026-12-05T02:00:00.000Z"),
  signedUpSince: new Date("2026-10-01T07:00:00.000Z"),
};

/** The deadline in words; must match BFCM_ENDS_AT in Los Angeles time (tested). */
export const CYBER_WEEK_DEADLINE_WORDS = "Friday, Dec 4, at 11:59 pm PT";

/** Inside the send window and the offer is still live (hard guard: never after BFCM_ENDS_AT). */
export function cyberWeekWindowOpen(now: Date): boolean {
  const t = now.getTime();
  return isBfcmActive(now) && t < BFCM_ENDS_AT.getTime() && t >= CYBER_WEEK_LAST_DAY.from.getTime() && t < CYBER_WEEK_LAST_DAY.until.getTime();
}

/** Which story the email tells: free ads waiting, or free ads not made yet. null = no honest story (blocked/failed trial). */
export function cyberWeekVariant(c: Pick<LifecycleCandidate, "trialRunId" | "readyAdCount" | "startedRun" | "trialBlocked">): "ready" | "start" | null {
  if (c.trialRunId && c.readyAdCount > 0) return "ready";
  if (!c.trialRunId && !c.startedRun && !c.trialBlocked) return "start";
  return null;
}

/** Audience rules on top of the shared suppression (test / paid / unsubscribed / replied, in select.ts suppressedFor). */
export function cyberWeekAudience(c: LifecycleCandidate): boolean {
  return c.adsSignup && !c.paid && !c.unlockBoughtAt && c.signedUpAt.getTime() >= CYBER_WEEK_LAST_DAY.signedUpSince.getTime() && cyberWeekVariant(c) !== null;
}

export interface CyberWeekEmailInput {
  firstName: string | null;
  brandName: string | null;
  variant: "ready" | "start";
  /** Their run page (ready) or /ads/app (start). Plain link. */
  url: string;
  unsubscribeUrl: string;
}

export function cyberWeekEmail(i: CyberWeekEmailInput): { subject: string; text: string } {
  const brand = i.brandName?.trim() || null;
  const ads =
    i.variant === "ready"
      ? [`Your free ads${brand ? ` for ${brand}` : ""} are ready. They are waiting for you here:`, i.url, "", `Here is the Cyber Week bonus. ${BFCM_UNLOCK_LINE}`]
      : ["You have not made your free ads yet. There is still time. Paste your website, and we make the ads for you. Start here:", i.url, "", `Here is the Cyber Week bonus. When your free ads are done: ${BFCM_UNLOCK_LINE}`];
  return {
    subject: "Cyber Week ends tonight",
    text: [
      `Hi ${i.firstName?.trim() || "there"},`,
      "",
      "Cyber Week ends tonight.",
      "",
      ...ads,
      "",
      `It ends tonight, ${CYBER_WEEK_DEADLINE_WORDS}. After that, the bonus is gone.`,
      "",
      "Got a question? Hit reply. I read and answer each one myself.",
      "",
      "Nolan",
      "",
      "--",
      `Don't want these emails? Unsubscribe: ${i.unsubscribeUrl}`,
    ].join("\n"),
  };
}
