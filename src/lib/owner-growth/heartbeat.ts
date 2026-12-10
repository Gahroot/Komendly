// Owner growth service: the work heartbeat. Is Ozzy actually doing work for this workspace, and if not, why not?
// Pure TS (engine COPYs it). Classification is honest: a quiet account is "idle by design" when there is nothing to act on,
// "blocked" only with a CONCRETE reason the owner can fix, and a quiet account with no findable reason is flagged internally
// ("stalled", never emailed to the owner: we don't know what to tell them).
import { GROWTH_ACTION_KINDS as K } from "./contracts";

export type HeartbeatStatus = "working" | "idle_by_design" | "blocked";
/** meta_disconnected | payment_failed | missing_facts | approvals_waiting | policy_expired are self-service fixes; stalled is internal only. */
export type BlockReason = "meta_disconnected" | "payment_failed" | "missing_facts" | "approvals_waiting" | "policy_expired" | "stalled";

export interface WorkCounts { marketingActions: number; attemptsSent: number; publishes: number; reports: number }
export const totalWork = (c: WorkCounts) => c.marketingActions + c.attemptsSent + c.publishes + c.reports;
export const EMPTY_WORK: WorkCounts = { marketingActions: 0, attemptsSent: 0, publishes: 0, reports: 0 };

/** MarketingAction kinds that are bookkeeping, not work done for the customer's customers: never counted as activity. */
export const NON_WORK_KINDS: readonly string[] = [
  K.policySet, K.merged, K.unmerged, K.dryRun, K.followUpDryRun, K.followUpSkipped, K.heartbeatBlocked, K.remediationSent, K.paused, K.resumed, K.sourceConnected, K.received,
];

export interface HeartbeatFacts {
  now: number;
  /** Days since the workspace's growth service (or first ad work) began. A brand-new account is never "blocked" for a quiet first week. */
  ageDays: number;
  pausedByOwner: boolean;
  subscription: "active" | "past_due" | "inactive";
  counts7: WorkCounts;
  counts14: WorkCounts;
  /** The workspace has ad work Ozzy is supposed to be doing (an active ads mandate). */
  expectsAds: boolean;
  metaConnected: boolean;
  /** MarketingMandate.state (needs_reconnect: the team-notice email already told the owner). */
  mandateState: string | null;
  briefGaps: string[];
  approvalsWaiting: number;
  oldestApprovalHours: number;
  policyExpired: boolean;
  /** Live inquiries received in the last 14 days (the thing there is to act on). */
  inquiries14: number;
  /** Owner-facing notices that already went out about the same cause (so we don't repeat them). */
  coveredBy: { teamNotice: boolean; winback: boolean };
}

export interface Heartbeat {
  status: HeartbeatStatus;
  reason: BlockReason | null;
  work7: number;
  work14: number;
  /** Plain sentence for the owner / report. */
  detail: string;
  /** Owner can fix it themselves and gets ONE email about it (false = already told them elsewhere, or internal only). */
  emailable: boolean;
  fix: { label: string; path: string } | null;
}

const FIX: Record<Exclude<BlockReason, "stalled">, { label: string; path: string }> = {
  meta_disconnected: { label: "Reconnect Meta", path: "/ads/team" },
  payment_failed: { label: "Update your payment method", path: "/ads/billing" },
  missing_facts: { label: "Fill in your business facts", path: "/ads/app/follow-up" },
  approvals_waiting: { label: "Review the replies waiting for you", path: "/ads/app/follow-up" },
  policy_expired: { label: "Renew your auto-reply rule", path: "/ads/app/follow-up" },
};

export function classifyHeartbeat(f: HeartbeatFacts): Heartbeat {
  const work7 = totalWork(f.counts7), work14 = totalWork(f.counts14);
  const base = { work7, work14 };
  if (f.pausedByOwner) return { ...base, status: "idle_by_design", reason: null, detail: "You paused Ozzy, so nothing is running.", emailable: false, fix: null };
  // Hard blockers stop work even if some happened earlier this week.
  const hard: Array<[BlockReason, string, boolean]> = [];
  if (f.subscription === "past_due") hard.push(["payment_failed", "Your last payment didn't go through, so Ozzy paused its work until it's fixed.", !f.coveredBy.winback]);
  if (f.expectsAds && (!f.metaConnected || f.mandateState === "needs_reconnect")) hard.push(["meta_disconnected", "Meta is disconnected, so Ozzy can't run or check your ads.", !f.coveredBy.teamNotice]);
  const h = hard[0];
  if (h) return { ...base, status: "blocked", reason: h[0], detail: h[1], emailable: h[2], fix: FIX[h[0] as Exclude<BlockReason, "stalled">] };
  if (work7 > 0) return { ...base, status: "working", reason: null, detail: `Ozzy did ${work7} thing${work7 === 1 ? "" : "s"} in the last 7 days.`, emailable: false, fix: null };
  if (f.ageDays < 7) return { ...base, status: "idle_by_design", reason: null, detail: "Ozzy is just getting started; nothing has needed doing yet.", emailable: false, fix: null };
  // Quiet for 7 days: is there a concrete reason?
  const soft: Array<[BlockReason, string]> = [];
  if (f.policyExpired && f.approvalsWaiting > 0) soft.push(["policy_expired", "Your auto-reply rule expired, so every reply now waits for you."]);
  if (f.approvalsWaiting > 0 && f.oldestApprovalHours >= 48) soft.push(["approvals_waiting", `${f.approvalsWaiting} repl${f.approvalsWaiting === 1 ? "y is" : "ies are"} waiting for your OK, the oldest for ${Math.round(f.oldestApprovalHours / 24)} days.`]);
  if (f.briefGaps.length && (f.inquiries14 > 0 || f.expectsAds)) soft.push(["missing_facts", `Ozzy is missing ${f.briefGaps.slice(0, 3).join(" and ")} to write good replies.`]);
  const s = soft[0];
  if (s) return { ...base, status: "blocked", reason: s[0], detail: s[1], emailable: true, fix: FIX[s[0] as Exclude<BlockReason, "stalled">] };
  // Nothing found. Nothing to act on = fine by design; something to act on and still nothing done = internal flag.
  if (f.inquiries14 === 0 && !f.expectsAds) return { ...base, status: "idle_by_design", reason: null, detail: "No new inquiries came in and no ads are running, so there was nothing for Ozzy to act on.", emailable: false, fix: null };
  if (f.inquiries14 === 0) return { ...base, status: "idle_by_design", reason: null, detail: "Your ads are set up but no leads or inquiries came in, so there was nothing to reply to.", emailable: false, fix: null };
  return { ...base, status: "blocked", reason: "stalled", detail: "Inquiries came in but Ozzy took no action. We're looking into it.", emailable: false, fix: null };
}

// ---------- the one remediation email ----------
export const REMEDIATION_MIN_GAP_DAYS = 7;   // never two remediation emails to one workspace within a week, whatever the reason
export const REMEDIATION_SAME_REASON_DAYS = 28; // the same reason again only after four weeks (and only if still blocked)
export const REMEDIATION_MAX_PER_60D = 3;

/** Stable dedupe key: one email per workspace + reason per four-week bucket. */
export const remediationKey = (workspaceId: string, reason: BlockReason, now: number) => `hb-mail:${workspaceId}:${reason}:${Math.floor(now / (REMEDIATION_SAME_REASON_DAYS * 86_400_000))}`;

export interface RemediationHistory { sentAt: number; reason: string }
/** Why NOT to send (null = send). Repetitive or already-covered emails are suppressed. */
export function remediationSuppressed(h: Heartbeat, history: RemediationHistory[], now: number): string | null {
  if (h.status !== "blocked" || !h.reason || h.reason === "stalled") return "not_owner_fixable";
  if (!h.emailable) return "already_notified_elsewhere";
  const day = 86_400_000;
  if (history.some((x) => now - x.sentAt < REMEDIATION_MIN_GAP_DAYS * day)) return "recent_remediation";
  if (history.some((x) => x.reason === h.reason && now - x.sentAt < REMEDIATION_SAME_REASON_DAYS * day)) return "same_reason_recently";
  if (history.filter((x) => now - x.sentAt < 60 * day).length >= REMEDIATION_MAX_PER_60D) return "over_cap";
  return null;
}

const esc = (x: string) => x.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Specific, self-service, one action. No blame, no hype, no claim about results. */
export function remediationMail(h: Heartbeat, o: { to: string; appUrl: string }): { to: string; subject: string; text: string; html: string; headers: Record<string, string> } {
  const fix = h.fix!;
  const url = `${o.appUrl.replace(/\/$/, "")}${fix.path}`;
  const subject = h.reason === "payment_failed" ? "Ozzy is paused: your payment didn't go through" : h.reason === "meta_disconnected" ? "Ozzy can't reach your Meta account" : "Ozzy needs one thing from you to keep working";
  const lines = [h.detail, `It takes a minute: ${fix.label.toLowerCase()} here. Ozzy picks up where it left off as soon as you do.`, "This is the only reminder about this. If the fix is on your side and you'd rather not, just ignore it."];
  const text = [...lines, `${fix.label}: ${url}`, "--", "Ozzy from Komendly"].join("\n\n");
  const html = `<!DOCTYPE html><html><body style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1a1530;padding:24px"><div style="max-width:560px">${lines.map((l) => `<p style="font-size:16px;line-height:1.6">${esc(l)}</p>`).join("")}<p><a href="${esc(url)}" style="display:inline-block;background:#6038c5;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none">${esc(fix.label)}</a></p><p style="color:#625970;font-size:13px">Ozzy from Komendly</p></div></body></html>`;
  return { to: o.to, subject, text, html, headers: { "X-Komendly-Notice": `work-heartbeat-${h.reason}` } };
}
