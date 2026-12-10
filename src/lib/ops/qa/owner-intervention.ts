// Record every time the owner had to step in by hand. WHEN TO CALL: any time a human does something the system should have done
// (re-ran a failed job, edited a customer's pack, fixed a payment, unpaused a domain, answered a question the bot missed, flipped a
// flag to recover) AND (since the Komendly-runs-on-Ozzy proof) every admin decision made by hand in a production path.
// Call it from the admin action or script that did it (admin routes use recordAdminIntervention in owner-intervention-server.ts).
// The weekly process review ranks these by recurrence so the repeated ones get a permanent fix; the daily komendly_scorecard
// counts them as operational labor and uses them to decide which cycles were unattended.
//
// Two classes (PRD §9 "record of manual interventions"):
//   exceptional = the system should have done it, or a human override/recovery (refund, retry a job, stop, suspend, credit fix, flag OFF).
//   routine     = planned or business-as-usual human work the design still asks for (approving an exec/offer item, answering a reply,
//                 a manual send, a payout, a planned go-live flag ON). Still labor, so still logged, but not a sign the system broke.
// Unknown kinds are exceptional: fail toward counting human work, never toward hiding it.
export const OWNER_INTERVENTION_EVENT = "owner_intervention";

export type InterventionClass = "exceptional" | "routine";

const ROUTINE_KINDS: ReadonlySet<string> = new Set([
  "exec_approve", "exec_reject", "exec_redirect", "offer_proposal_approve", "offer_proposal_reject", "manual_reply_handled",
  "manual_send_gift", "partner_approve", "partner_reject", "partner_pause", "partner_mark_paid", "meta_account_selected",
  "flag_enable", "social_setting", "outbound_queue_leads", "outbound_settings", "feature_admin_action", "deploy_marker", "self_ads_proposal_decision",
]);

/** exceptional vs routine for a snake_case kind (see the table above). */
export function classifyIntervention(kind: string): InterventionClass {
  return ROUTINE_KINDS.has(kind.trim().toLowerCase()) ? "routine" : "exceptional";
}

/** Rough labor minutes per class when the caller does not know (labelled "estimated" wherever it is shown). */
export const DEFAULT_MINUTES: Record<InterventionClass, number> = { exceptional: 15, routine: 5 };

interface EventDb { adsEvent: { create(args: { data: { name: string; props: object } }): Promise<unknown> } }
export interface InterventionOpts { class?: InterventionClass; minutes?: number; via?: string }

/** kind: short snake_case label, e.g. "rerun_ad_job", "manual_refund", "unpause_domain". note: one line, no secrets, no customer emails. */
export async function recordOwnerIntervention(db: EventDb, kind: string, note: string, opts: InterventionOpts = {}): Promise<void> {
  const k = kind.trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 60);
  if (!k) return;
  const minutes = typeof opts.minutes === "number" && Number.isFinite(opts.minutes) && opts.minutes >= 0 ? Math.min(Math.round(opts.minutes), 600) : null;
  try {
    await db.adsEvent.create({ data: { name: OWNER_INTERVENTION_EVENT, props: { kind: k, class: opts.class ?? classifyIntervention(k), note: note.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email]").slice(0, 300), ...(minutes !== null ? { minutes } : {}), ...(opts.via ? { via: opts.via.slice(0, 80) } : {}) } } });
  } catch {
    /* recording must never break the action being recorded */
  }
}
