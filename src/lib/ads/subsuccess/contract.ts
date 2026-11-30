// Subscriber Success program: shared names + switches (pure TS; engine COPYs src/lib/ads/subsuccess/).
// Engine loop: engine/src/subsuccess/. Flag `subscriber_success` (in EMERGENCY_FLAGS) turns the whole loop on/off.
// SUBSCRIBER_SUCCESS_DRY (default "1"): touches + boosts are only drafted/recorded. SUBSCRIBER_SUCCESS_REMAKE=1: the
// always-full re-render of failed ads runs live (it only re-runs existing ad generation; costs no cash).
export const SUBSCRIBER_SUCCESS_FLAG = "subscriber_success";
export const SS_HEARTBEAT = "subscriber_success";
/** One per workspace per UTC day (or when the band changes): {score, band, reasons, signals}. */
export const SS_HEALTH_EVENT = "subsuccess_health";
/** Ad sent back for a fresh render by the always-full pass: {adId, runId, kind, live, reason}. */
export const SS_REMAKE_EVENT = "subsuccess_remake";
/** A touch drafted (dry) or sent: {kind, reason, dry, sent, subject, text, verdicts, blockedBy}. */
export const SS_TOUCH_EVENT = "subsuccess_touch";
/** A usage boost decided (dry) or granted: {key, moment, pct, credits, expiresAt, dry, ledgerId}. */
export const SS_BOOST_EVENT = "subsuccess_boost";
/** Full per-workspace cycle plan (what it did / would do), for admin + the dry-run report. */
export const SS_PLAN_EVENT = "subsuccess_plan";
/** email_sent kind prefix for success touches (other systems' caps count email_sent rows). */
export const SS_EMAIL_KIND_PREFIX = "success_";

export const isSuccessDry = (env: Record<string, string | undefined>): boolean => env.SUBSCRIBER_SUCCESS_DRY !== "0";
export const remakeLive = (env: Record<string, string | undefined>): boolean => env.SUBSCRIBER_SUCCESS_REMAKE === "1";
/** Founder quiet period: no success touch to anyone before this (default 2 Dec 2026 00:00 UTC). */
export function quietUntil(env: Record<string, string | undefined>): Date {
  const d = new Date(env.SUBSCRIBER_SUCCESS_QUIET_UNTIL || "2026-12-02T00:00:00Z");
  return Number.isNaN(d.getTime()) ? new Date("2026-12-02T00:00:00Z") : d;
}

/**
 * The success program owns a subscriber's non-transactional mail only while it can actually send (flag on, not dry).
 * Then generic drips that would overlap (expansion, studio drop, free_ads_ways) skip subscribers.
 */
export function successOwnsSubscriberMail(flagOn: boolean, env: Record<string, string | undefined>): boolean {
  return flagOn && !isSuccessDry(env);
}
/** Engine (live only) asks the web to grant a boost: {workspaceId, key, moment, pct, credits, expiresAt}. */
export const SS_BOOST_REQUEST_EVENT = "subsuccess_boost_request";
/** Web executor's outcome per request (claimed first as "pending"): {requestId, status, note}. */
export const SS_BOOST_RESULT_EVENT = "subsuccess_boost_result";
