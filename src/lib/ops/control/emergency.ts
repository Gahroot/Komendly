// Emergency stop: which flags "pause all outbound" turns off. Pure plan + reversible (resume restores exactly what was on).
// Deliberately only SENDING/POSTING/outreach flags. Inbound handling, billing, delivery and monitoring keep running.
export const EMERGENCY_FLAGS = [
  "outbound", "lifecycle_email", "proof_checkin", "sys_creative_outreach", "sys_creative_publish", "sys_reels", "sys_nurture", "sys_review_gifts", "sys_ad_watch",
  "sys_reactivation", "sys_expansion", "sys_winback", "sys_checkout_recovery", "sys_optimizer_digest", "sys_revenue_digest", "sys_ops_digest", "sys_ai_assistant", "sys_activation", "sys_proof", "sys_cancel_save",
  "ops_coder", // ops-coder service: pushes code fixes to main (ops-coder/README.md)
  "ops_agent", // Ozzy Ops agent: customer replies, refunds/credits requests, Nolan escalations (src/lib/ops/agent/)
  "sys_build_to_coder", // exec build_request -> ops-coder tasks (src/lib/exec/build-bridge.ts)
  "sys_follow_up", // Ozzy live follow-up to merchants' buyers (engine/src/jobs/follow-up-live.ts)
  "sys_komendly_website_first_reply", // Internal only; independent of other businesses and included in emergency stop.
  "sys_inquiry_reply", // Owner growth: Ozzy's first reply to a business's website inquiries (src/lib/owner-growth/); off = dry run
  "sys_growth_digest", // Owner growth: weekly results email to opted-in owners (src/app/api/cron/owner-growth); off = none sent
  "sys_work_heartbeat", // Owner growth: one self-service remediation email when Ozzy's work is blocked (src/lib/owner-growth/heartbeat*.ts); off = the daily check does nothing
  "sys_renewal_report", // Owner growth: renewal-period summary email, queued by the Stripe renewal webhook (src/lib/owner-growth/report*.ts); off = none sent
  "sys_inquiry_followup", // Owner growth: step-2 follow-up to an unanswered inquiry (src/lib/owner-growth/followup*.ts); off = dry run
  "sys_customer_organic", // Customer organic posting to the customer's OWN Facebook Page/Instagram (engine/src/growth/customer-organic.ts); off = dry run
  "sys_free_audit", // Free account audit (/free-audit): the one emailed report link to a visitor who asked for it (src/lib/growth/free-audit-server.ts); off = form shows a pause note, nothing sent
  "subscriber_success", // Subscriber Success program: always-full re-renders, success emails, usage boosts (engine/src/subsuccess/)
  "sys_team_ops", // Ozzy's ad team loop (engine/src/jobs/team-ops.ts): launches/changes Meta campaigns. The stop route also raises team_ops_kill so running campaigns pause
  "sys_ozzy_captain_checkins", // Captain Ozzy check-ins (CAPTAIN_CHECKINS_FLAG, engine/src/captain/checkins.ts): self-started weekly check-in and renewal report turns in the owner's chat; off = Captain never starts a turn on its own
  "sys_ozzy_captain_sales", // Captain Ozzy sales launches (CAPTAIN_SALES_FLAG, src/lib/captain/server.ts): owner-approved sales campaigns in the customer's ad account; off = purchase launches are refused (per-workspace keys stay, but approvals also need sys_ozzy_captain_actions)
  "sys_ozzy_captain_google", // Captain Ozzy Google Ads (CAPTAIN_GOOGLE_FLAG, src/lib/captain/google-plan.ts): owner-approved Google search campaigns from chat (created paused, started by a second click); off = Ozzy only links to the Google page and approvals are refused. Running campaigns are paused in the ad pack or Google Ads
  "sys_ozzy_captain_actions", // Captain Ozzy actions (CAPTAIN_ACTIONS_FLAG, src/lib/captain/): proposals, delegated work and owner-approved campaign changes; off = Captain only reads and answers, approvals are refused
  "giveaway_emails", // Giveaway emails (entry confirmation, winner / everyone-else after the draw, one reminder; src/lib/ads/giveaway-server.ts, /api/cron/giveaway); off = none sent
  "sys_lead_alerts", // Instant Meta lead emails to owners (/api/meta-webhooks/leadgen + engine/src/jobs/lead-backfill.ts); off = no lead emails (the backfill still stores missed leads silently)
] as const;
/** Flags the emergency stop RAISES (turns on) because the system's own off switch doesn't pause what it already started. */
export const EMERGENCY_RAISE_FLAGS = ["team_ops_kill"] as const;
export const EMERGENCY_EVENT = "ops_emergency_stop";

export interface StopPlan { turnOff: string[]; alreadyOff: string[] }

export function planStop(flags: Record<string, boolean>): StopPlan {
  const turnOff = EMERGENCY_FLAGS.filter((k) => flags[k]);
  return { turnOff: [...turnOff], alreadyOff: EMERGENCY_FLAGS.filter((k) => !flags[k]) };
}

/** Raise flags a stop should turn on: only those currently off (so resume lowers only what the stop raised). */
export function planRaise(flags: Record<string, boolean>): string[] {
  return EMERGENCY_RAISE_FLAGS.filter((k) => !flags[k]);
}

/** Flags to lower again on resume (what the matching stop raised, stored in the stop event). */
export function planResumeRaised(stopProps: unknown): string[] {
  const on = (stopProps as { raised?: unknown } | null)?.raised;
  return Array.isArray(on) ? on.filter((k): k is string => typeof k === "string" && (EMERGENCY_RAISE_FLAGS as readonly string[]).includes(k)) : [];
}

/** Resume restores only what the matching stop turned off (stored in the stop event). */
export function planResume(stopProps: unknown): string[] {
  const off = (stopProps as { turnedOff?: unknown } | null)?.turnedOff;
  return Array.isArray(off) ? off.filter((k): k is string => typeof k === "string" && (EMERGENCY_FLAGS as readonly string[]).includes(k)) : [];
}
