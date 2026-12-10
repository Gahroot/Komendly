// "Needs your OK": Ozzy asks before it changes anything (ask-first). Pure and client-safe.
// A proposal and its answer are AdsEvent rows (no schema change); the newest answer wins. An ask nobody answers drops off after
// PROPOSAL_TTL_DAYS and the ad simply keeps running: doing nothing is always the safe default.
import { toMinorUnits } from "@/lib/ads/meta/publish-options";
import { moneyMinor } from "./limit";

export const PROPOSAL_EVENT = "ozzy_proposal";
export const PROPOSAL_DECIDED_EVENT = "ozzy_proposal_decided";
/** Global stop for creating new asks (AdsFeatureFlag), same pattern as meta_limits_kill. Existing asks stay answerable. */
export const PROPOSALS_KILL_FLAG = "meta_proposals_kill";

export const PROPOSAL_TTL_DAYS = 7;
/** After asking about an ad, don't ask about it again for this long (answered or not). */
export const PROPOSAL_COOLDOWN_DAYS = 14;
export const WINDOW_DAYS = 7;
/** An ad is only judged after it has had this long to run. */
export const MIN_AD_AGE_DAYS = 3;
export const MIN_SPEND_MAJOR = 20;
/** The owner's other ads must have brought at least this many results before one with none looks like the weak one. Otherwise we can't tell a weak ad from tracking that isn't set up. */
export const MIN_OTHER_RESULTS = 2;
export const MAX_PER_RUN = 3;

export type Decision = "approved" | "declined" | "undone";
export type ResultKind = "sales" | "leads";

export interface ProposalProps {
  proposalId: string;
  type: "pause_ad";
  metaAdId: string;
  /** The Komendly ad it came from (for the picture). */
  adId: string | null;
  campaignId: string;
  headline: string | null;
  currency: string;
  spentMinor: number;
  resultKind: ResultKind;
  othersResults: number;
  windowDays: number;
}

export function parseProposalProps(v: unknown): ProposalProps | null {
  const p = v as Partial<ProposalProps> | null;
  if (!p || typeof p !== "object") return null;
  if (typeof p.proposalId !== "string" || p.type !== "pause_ad" || typeof p.metaAdId !== "string" || !/^\d+$/.test(p.metaAdId)) return null;
  if (typeof p.campaignId !== "string" || typeof p.spentMinor !== "number" || typeof p.othersResults !== "number") return null;
  return {
    proposalId: p.proposalId, type: "pause_ad", metaAdId: p.metaAdId, adId: typeof p.adId === "string" ? p.adId : null, campaignId: p.campaignId,
    headline: typeof p.headline === "string" && p.headline.trim() ? p.headline.trim() : null,
    currency: typeof p.currency === "string" && /^[A-Z]{3}$/.test(p.currency) ? p.currency : "USD", spentMinor: Math.max(0, Math.round(p.spentMinor)),
    resultKind: p.resultKind === "leads" ? "leads" : "sales", othersResults: Math.max(0, Math.round(p.othersResults)),
    windowDays: typeof p.windowDays === "number" && p.windowDays > 0 ? Math.round(p.windowDays) : WINDOW_DAYS,
  };
}

/** What Meta says about one ad over the last WINDOW_DAYS. */
export interface AdStat {
  metaAdId: string;
  adId: string | null;
  campaignId: string;
  headline: string | null;
  /** Meta effective status is ACTIVE (not paused, in review or ended). */
  active: boolean;
  ageDays: number;
  spendMinor: number;
  sales: number;
  leads: number;
}

export type ProposalDraft = Omit<ProposalProps, "proposalId">;

/**
 * Ads that spent real money and brought nothing while the owner's other ads did bring results. Deterministic: no AI decides this.
 * Never proposes the last running ad in a campaign, never an ad that is still new, never when nothing else has results.
 */
export function proposePauses(ads: AdStat[], currency: string): ProposalDraft[] {
  const minSpend = toMinorUnits(MIN_SPEND_MAJOR, currency);
  const taken = new Set<string>();
  const out: ProposalDraft[] = [];
  const candidates = ads.filter((a) => a.active && a.ageDays >= MIN_AD_AGE_DAYS && a.spendMinor >= minSpend && a.sales + a.leads === 0).sort((x, y) => y.spendMinor - x.spendMinor);
  for (const a of candidates) {
    if (out.length >= MAX_PER_RUN) break;
    const others = ads.filter((o) => o.metaAdId !== a.metaAdId);
    const sales = others.reduce((s, o) => s + o.sales, 0);
    const leads = others.reduce((s, o) => s + o.leads, 0);
    const resultKind: ResultKind = sales >= leads ? "sales" : "leads";
    const othersResults = resultKind === "sales" ? sales : leads;
    if (othersResults < MIN_OTHER_RESULTS) continue;
    if (!others.some((o) => o.active && o.campaignId === a.campaignId && !taken.has(o.metaAdId))) continue;
    taken.add(a.metaAdId);
    out.push({ type: "pause_ad", metaAdId: a.metaAdId, adId: a.adId, campaignId: a.campaignId, headline: a.headline, currency, spentMinor: a.spendMinor, resultKind, othersResults, windowDays: WINDOW_DAYS });
  }
  return out;
}

// ---------- words ----------

export const DEFAULT_NOTE = "If you do nothing, we leave it running.";
export const WHAT_HAPPENS = "Pausing it stops it spending. Nothing is deleted, and you can turn it back on.";

export const titleFor = (p: Pick<ProposalProps, "headline">): string => `Pause “${p.headline ?? "this ad"}”?`;

export function reasonFor(p: Pick<ProposalProps, "spentMinor" | "currency" | "resultKind" | "othersResults" | "windowDays">): string {
  const noun = p.resultKind === "sales" ? "sales" : "leads";
  return `It spent ${moneyMinor(p.spentMinor, p.currency)} in the last ${p.windowDays} days and brought no ${noun}. Your other ads brought ${p.othersResults}.`;
}

export function numbersFor(p: Pick<ProposalProps, "spentMinor" | "currency" | "resultKind" | "othersResults">): Array<{ label: string; value: string }> {
  return [
    { label: "Spent", value: moneyMinor(p.spentMinor, p.currency) },
    { label: p.resultKind === "sales" ? "Sales" : "Leads", value: "0" },
    { label: "Your other ads", value: String(p.othersResults) },
  ];
}

/** One line, written as Ozzy would say it (the activity feed and the alert example use it). */
export function askLine(p: Pick<ProposalProps, "headline" | "spentMinor" | "currency" | "resultKind" | "windowDays">): string {
  const noun = p.resultKind === "sales" ? "sales" : "leads";
  return `Ozzy wants to pause “${p.headline ?? "an ad"}”: ${moneyMinor(p.spentMinor, p.currency)} spent in ${p.windowDays} days, no ${noun}.`;
}

// ---------- state ----------

export interface ProposalEventRow { createdAt: Date | string; props: unknown }
export interface PendingProposal { createdAt: string; expiresAt: string; props: ProposalProps }

const iso = (d: Date | string) => (typeof d === "string" ? new Date(d) : d).toISOString();
const DAY = 86_400_000;

/** The newest answer per proposal. */
export function latestDecisions(decisions: ProposalEventRow[]): Map<string, Decision> {
  const out = new Map<string, Decision>();
  const sorted = [...decisions].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  for (const d of sorted) {
    const p = d.props as { proposalId?: unknown; decision?: unknown } | null;
    if (typeof p?.proposalId !== "string") continue;
    if (p.decision === "approved" || p.decision === "declined" || p.decision === "undone") out.set(p.proposalId, p.decision);
  }
  return out;
}

/** Asks nobody has answered yet and that haven't run out. Newest first. */
export function pendingProposals(proposals: ProposalEventRow[], decisions: ProposalEventRow[], now: Date): PendingProposal[] {
  const answered = latestDecisions(decisions);
  const out: PendingProposal[] = [];
  for (const e of proposals) {
    const props = parseProposalProps(e.props);
    if (!props || answered.has(props.proposalId)) continue;
    const created = new Date(e.createdAt);
    const expires = new Date(created.getTime() + PROPOSAL_TTL_DAYS * DAY);
    if (expires.getTime() <= now.getTime()) continue;
    out.push({ createdAt: iso(created), expiresAt: iso(expires), props });
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export interface ApprovedPause { proposalId: string; props: ProposalProps; pausedAt: string }

/** Ads the owner said OK to pause and has not turned back on, newest first. This is how an OK is taken back later, after the toast is gone. */
export function approvedPauses(proposals: ProposalEventRow[], decisions: ProposalEventRow[]): ApprovedPause[] {
  const sorted = [...decisions].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  const last = new Map<string, { decision: string; at: Date | string }>();
  for (const d of sorted) {
    const p = d.props as { proposalId?: unknown; decision?: unknown } | null;
    if (typeof p?.proposalId === "string" && typeof p.decision === "string") last.set(p.proposalId, { decision: p.decision, at: d.createdAt });
  }
  const out: ApprovedPause[] = [];
  for (const e of proposals) {
    const props = parseProposalProps(e.props);
    const l = props ? last.get(props.proposalId) : undefined;
    if (props && l?.decision === "approved") out.push({ proposalId: props.proposalId, props, pausedAt: iso(l.at) });
  }
  return out.sort((a, b) => b.pausedAt.localeCompare(a.pausedAt));
}

/** True when we asked about this ad recently, answered or not: don't ask again yet. */
export function askedRecently(metaAdId: string, proposals: ProposalEventRow[], now: Date): boolean {
  return proposals.some((e) => {
    const p = parseProposalProps(e.props);
    return p?.metaAdId === metaAdId && now.getTime() - new Date(e.createdAt).getTime() < PROPOSAL_COOLDOWN_DAYS * DAY;
  });
}
