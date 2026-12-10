// Komendly as its own first Ozzy customer: the "mandate-style" record for the 'AI Consulting' ad account (act_838454441892655) and the
// fail-closed daily cap on what Ozzy may even PROPOSE to spend on Komendly's own acquisition. Pure TS (engine copies src/lib/exec/).
//
// Why an event and not a MarketingMandate row: team-ops (engine/src/jobs/team-ops.ts) runs every active MarketingMandate as a LOCAL
// lead-gen campaign (ZIPs, OUTCOME_LEADS). Komendly's objective is paid signups/purchases, so a MarketingMandate row would be picked up
// and run with the wrong objective. This record is read ONLY by the Komendly self-review and the scorecard, and nothing here launches
// or edits a campaign: approved proposals stay a human/ads-team step until Purchase-objective launching exists.
//
// TWO KEYS, both default CLOSED (spend 0):
//   1. the owner-written record (scripts/komendly-self-seed.ts --apply): status "active" + dailyCapCents 1..1000 (<= $10/day), and
//   2. EXEC_AUTHORITY.metaSpendCents in authority-defaults.ts (read-only constant, 0 today; only the owner edits it and deploys).
// effective cap = min(record cap, EXEC_AUTHORITY.metaSpendCents, SELF_AD_HARD_CEILING_CENTS_PER_DAY). Anything missing, malformed,
// above the ceiling or not for this ad account yields 0. Reducing spend or pausing is never blocked.
import { EXEC_AUTHORITY } from "./authority-defaults";
import { asObj } from "./types";

export const SELF_AD_ACCOUNT = { id: "act_838454441892655", name: "AI Consulting" } as const;
export const SELF_MANDATE_EVENT = "komendly_self_mandate";
export const SELF_AD_PROPOSAL_EVENT = "komendly_self_ad_proposal";
/** The founder authorized at most $10/day on this account, and only if really needed. A record above this is rejected, not clamped. */
export const SELF_AD_HARD_CEILING_CENTS_PER_DAY = 1000;
export const SELF_OBJECTIVE = "paid_signups_purchases" as const;

export type SelfMandateStatus = "paused" | "active" | "stopped";
export interface SelfMandate {
  status: SelfMandateStatus; objective: typeof SELF_OBJECTIVE; adAccountId: string; adAccountName: string; workspaceId: string | null;
  dailyCapCents: number; setBy: string; setAt: string; note: string | null;
}

/** Strict parse: wrong shape, wrong account, wrong objective or an out-of-range cap returns null. */
export function parseSelfMandate(props: unknown): SelfMandate | null {
  const p = asObj(props);
  const status = p.status;
  if (status !== "paused" && status !== "active" && status !== "stopped") return null;
  if (p.objective !== SELF_OBJECTIVE || p.adAccountId !== SELF_AD_ACCOUNT.id) return null;
  const cap = p.dailyCapCents;
  if (typeof cap !== "number" || !Number.isInteger(cap) || cap < 0 || cap > SELF_AD_HARD_CEILING_CENTS_PER_DAY) return null;
  return { status, objective: SELF_OBJECTIVE, adAccountId: SELF_AD_ACCOUNT.id, adAccountName: String(p.adAccountName ?? SELF_AD_ACCOUNT.name), workspaceId: typeof p.workspaceId === "string" ? p.workspaceId : null, dailyCapCents: cap, setBy: String(p.setBy ?? "unknown"), setAt: String(p.setAt ?? ""), note: typeof p.note === "string" ? p.note : null };
}

/** Newest record wins. If the newest record is invalid the answer is null (closed), never an older "active" one. Rows newest first. */
export function foldSelfMandate(rows: ReadonlyArray<{ props: unknown }>): SelfMandate | null {
  const newest = rows[0];
  return newest ? parseSelfMandate(newest.props) : null;
}

export interface SelfAdCap { enabled: boolean; dailyCapCents: number; reasons: string[] }
export function effectiveSelfAdCap(mandate: SelfMandate | null, authority: { metaSpendCents: number } = EXEC_AUTHORITY): SelfAdCap {
  const closed = (r: string): SelfAdCap => ({ enabled: false, dailyCapCents: 0, reasons: [r] });
  if (!mandate) return closed("no Komendly self mandate record (or the newest one is invalid): spend stays $0");
  if (mandate.status !== "active") return closed(`mandate is ${mandate.status}: spend stays $0`);
  if (!(mandate.dailyCapCents > 0)) return closed("the founder-set daily cap is $0");
  const auth = Number(authority.metaSpendCents);
  if (!Number.isFinite(auth) || auth <= 0) return closed("EXEC_AUTHORITY.metaSpendCents is 0: the owner has not opened the code-level authority");
  const cap = Math.min(mandate.dailyCapCents, auth, SELF_AD_HARD_CEILING_CENTS_PER_DAY);
  return { enabled: cap > 0, dailyCapCents: cap, reasons: [`cap ${cap}c/day = min(founder ${mandate.dailyCapCents}c, authority ${auth}c, ceiling ${SELF_AD_HARD_CEILING_CENTS_PER_DAY}c)`] };
}

/** Would this daily budget be inside the cap? Always needsOwner: Ozzy only ever proposes Komendly's own ad changes. */
export function checkSelfAdChange(proposedDailyCents: number, cap: SelfAdCap): { allowed: boolean; needsOwner: true; reason: string } {
  if (!Number.isFinite(proposedDailyCents) || proposedDailyCents < 0) return { allowed: false, needsOwner: true, reason: "invalid budget" };
  if (proposedDailyCents === 0) return { allowed: true, needsOwner: true, reason: "pausing/zero spend is never blocked" };
  if (!cap.enabled) return { allowed: false, needsOwner: true, reason: cap.reasons[0] ?? "cap closed" };
  return proposedDailyCents <= cap.dailyCapCents ? { allowed: true, needsOwner: true, reason: "inside the cap; the owner still approves" } : { allowed: false, needsOwner: true, reason: `${proposedDailyCents}c/day is over the ${cap.dailyCapCents}c/day cap` };
}

export interface SelfAdProposalInput { kind: "launch_purchase_campaign" | "change_daily_budget" | "pause_campaign" | "change_creative_or_audience"; title: string; rationale: string; dailyBudgetCents: number; hypothesis: string; evidence: string[] }
/** Props for a komendly_self_ad_proposal event. Always status "proposed", always owner-approved, never executable by code. */
export function buildSelfAdProposal(i: SelfAdProposalInput, cap: SelfAdCap, now: Date): Record<string, unknown> {
  const check = checkSelfAdChange(i.dailyBudgetCents, cap);
  return {
    business: "komendly", status: "proposed", kind: i.kind, title: i.title.slice(0, 140), rationale: i.rationale.slice(0, 400), hypothesis: i.hypothesis.slice(0, 300), evidence: i.evidence.slice(0, 5).map((e) => e.slice(0, 200)),
    adAccountId: SELF_AD_ACCOUNT.id, adAccountName: SELF_AD_ACCOUNT.name, metaObjective: "OUTCOME_SALES", optimizationEvent: "Purchase (Komendly Pixel + CAPI)",
    dailyBudgetCents: Math.max(0, Math.round(i.dailyBudgetCents)), capCentsPerDay: cap.dailyCapCents, withinCap: check.allowed, capReason: check.reason,
    ownerApprovalRequired: true, executableByCode: false, proposedAt: now.toISOString(),
  };
}
