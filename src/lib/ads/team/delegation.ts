// Delegation of EXISTING (externally created) Meta campaigns to Ozzy's team. Pure TS + zod (no Next/Prisma): shared by the
// web consent flow and the engine (engine/src/jobs/team-delegation.ts). Prisma glue lives in ./delegation-server.ts.
//
// Rules the engine enforces (every one is tested in engine/test/team-delegation.test.ts):
//  - Only campaigns with an active MarketingDelegation row (plus the campaign Komendly created) are ever touched.
//  - Only a signed-in human creates one (requireTeamAccess({ human: true }); /api/ads/team/authorize/* is refused for API keys).
//  - The team never raises anything: it can lower the campaign's daily budget to the owner's ceiling, pause it, or pause
//    losing ads. Spend of delegated campaigns counts against the SAME monthly limit as the Komendly campaign.
//  - Revoking pauses first (unless the owner chose "keep running"), then releases. Cancel/stop honours keepRunningOnCancel.
import { z } from "zod";
import { dailyBudgetMinor, formatMoney } from "./contracts";

export const DELEGATION_CONSENT_VERSION = "2026-12-10";
export const DELEGATION_STATUSES = ["active", "revoking", "revoked"] as const;
export type DelegationStatus = (typeof DELEGATION_STATUSES)[number];
export const DELEGATION_STATES = ["pending", "running", "capped", "held", "owner_paused", "blocked", "released", "gone"] as const;
export type DelegationState = (typeof DELEGATION_STATES)[number];
/** Smallest daily budget Meta accepts for an ad set (minor units). */
export const MIN_DAILY_BUDGET_MINOR = 100;

export const stripAct = (id: string): string => id.replace(/^act_/, "");

// ---------- owner-facing views (web <-> UI) ----------
export interface DelegationView {
  id: string;
  metaCampaignId: string;
  campaignName: string | null;
  status: string;
  state: string;
  stateReason: string | null;
  dailyBudgetCeilingMinor: number;
  keepRunningOnCancel: boolean;
  consentedAt: string;
  revokedAt: string | null;
}
export interface DelegationCandidate {
  id: string;
  name: string;
  status: string;
  objective: string | null;
  dailyBudgetMinor: number | null;
  eligible: boolean;
  /** Why the team can't take this campaign (shown to the owner). */
  reason: string | null;
}

/** Can the team safely operate this existing campaign? It needs a daily budget it can bound (lifetime-budget campaigns can't be). */
export function candidateEligibility(c: { status: string; effectiveStatus?: string; dailyBudgetMinor: number | null; lifetimeBudgetMinor?: number | null; managedByKomendly?: boolean; delegated?: boolean }): { eligible: boolean; reason: string | null } {
  if (c.managedByKomendly) return { eligible: false, reason: "This is the campaign the team created for you already." };
  if (c.delegated) return { eligible: false, reason: "Already delegated." };
  if (c.status === "DELETED" || c.status === "ARCHIVED") return { eligible: false, reason: "This campaign is archived." };
  if ((c.lifetimeBudgetMinor ?? 0) > 0) return { eligible: false, reason: "It uses a lifetime budget. The team can only look after campaigns with a daily budget." };
  return { eligible: true, reason: null };
}

// ---------- consent ----------
export interface DelegationInput { metaCampaignId: string; dailyBudgetCeilingMinor: number; keepRunningOnCancel: boolean; consentText: string | null }

const Money = z.union([z.number(), z.string()]).transform((v) => (typeof v === "number" ? v : Number(v.replace(/[$,\s]/g, ""))));
const DelegationBody = z.object({
  metaCampaignId: z.string().trim().regex(/^\d{5,25}$/, "Pick one of your Meta campaigns."),
  dailyBudgetCeiling: Money.pipe(z.number().finite("Enter a daily budget ceiling in dollars.")),
  keepRunningOnCancel: z.boolean().optional().default(false),
  agreed: z.literal(true, { error: "Please tick the box to delegate this campaign." }),
  consentText: z.string().optional(),
});

/** Validate an untrusted owner submission. Money comes in as whole dollars (`dailyBudgetCeiling`). */
export function parseDelegationInput(body: unknown): { ok: true; value: DelegationInput } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, error: "Pick a campaign, set a daily ceiling and agree." };
  const r = DelegationBody.safeParse(body);
  if (!r.success) return { ok: false, error: r.error.issues[0]?.message ?? "Check the form and try again." };
  const minor = Math.round(r.data.dailyBudgetCeiling * 100);
  if (minor < MIN_DAILY_BUDGET_MINOR) return { ok: false, error: "The daily budget ceiling must be at least $1." };
  return { ok: true, value: { metaCampaignId: r.data.metaCampaignId, dailyBudgetCeilingMinor: minor, keepRunningOnCancel: r.data.keepRunningOnCancel, consentText: r.data.consentText ?? null } };
}

/** The ceiling can never be above what the owner's monthly limit allows per day. Null = ok. */
export function validateCeiling(ceilingMinor: number, monthlyLimitMinor: number, currency = "USD"): string | null {
  const max = dailyBudgetMinor(monthlyLimitMinor);
  if (ceilingMinor > max) return `That's more than your monthly limit allows per day (${formatMoney(max, currency)}). Pick a lower ceiling or raise your monthly limit first.`;
  return null;
}

/** What the team may really spend per day on a delegated campaign: the owner's ceiling, never above the mandate's daily pace. */
export function effectiveCeilingMinor(ceilingMinor: number, monthlyLimitMinor: number): number {
  return Math.max(MIN_DAILY_BUDGET_MINOR, Math.min(ceilingMinor, dailyBudgetMinor(monthlyLimitMinor)));
}

/** The exact text the owner agrees to (stored verbatim on the delegation). */
export function delegationConsentText(o: { campaignName: string; campaignId: string; adAccountName: string; businessName: string; dailyBudgetCeilingMinor: number; monthlyLimitMinor: number; currency: string; keepRunningOnCancel: boolean }): string {
  const ceil = formatMoney(o.dailyBudgetCeilingMinor, o.currency);
  const limit = formatMoney(o.monthlyLimitMinor, o.currency);
  return [
    `I let Komendly (Ozzy's AI marketing team) look after my existing Meta campaign "${o.campaignName}" (ID ${o.campaignId}) in my ad account "${o.adAccountName}" for ${o.businessName}.`,
    `The team may pause the campaign, pause ads that clearly underperform, and lower its daily budget. It will never raise a budget, never go above ${ceil} a day on this campaign, and never touch any other campaign I haven't delegated.`,
    `Spend on this campaign counts toward my ${limit} monthly limit. Meta reports spend with a delay, so Komendly's check is a safeguard, not a hard cap: a hard cap is only what I set in Meta myself.`,
    o.keepRunningOnCancel
      ? `If I cancel or stop the team, this campaign keeps running as it is and Komendly lets go of it.`
      : `If I cancel or stop the team, Komendly pauses this campaign first and then lets go of it.`,
    `I can take the campaign back at any time on my team page: Komendly pauses it first, unless I chose to keep it running. Results are not guaranteed.`,
  ].join(" ");
}

// ---------- stop / cancel behaviour ----------
export interface DelegationStopPlan { pause: boolean; revoke: boolean }

/**
 * What the team does with a delegated campaign when it stops. `code` is a StopCode (stopVerdict) or a team_pause reason.
 * Cancelling or ending the service (subscription ended, owner stopped, refund) releases the campaign and honours the owner's
 * keepRunningOnCancel choice (default false = pause). Every other stop (safety switch, account hold, owner pause, Meta
 * disconnect, a limit change) always pauses and keeps the delegation, so the team can resume when it is safe.
 */
export function delegationStopPlan(code: string, keepRunningOnCancel: boolean): DelegationStopPlan {
  const cancel = code === "subscription_ended" || code === "owner_stopped" || code === "refund";
  if (cancel) return { pause: !keepRunningOnCancel, revoke: true };
  return { pause: true, revoke: false };
}

// ---------- budget ceiling ----------
export interface CeilingAdSet { id: string; dailyBudgetMinor: number; lifetimeBudgetMinor: number; active: boolean }
export type CeilingPlan =
  | { ok: true; totalMinor: number; changes: Array<{ kind: "campaign" | "adset"; id: string; fromMinor: number; toMinor: number }> }
  | { ok: false; reason: string };

/**
 * Keep a delegated campaign's total daily budget at or below `ceilingMinor`. Pure: returns the lowering writes needed, never a
 * raise. `ok:false` = the budget can't be bounded (lifetime-budget ad sets) or can't fit under the ceiling: the caller pauses.
 */
export function planBudgetCeiling(o: { ceilingMinor: number; campaignDailyBudgetMinor: number | null; campaignLifetimeBudgetMinor?: number | null; adSets: CeilingAdSet[] }): CeilingPlan {
  const ceil = Math.floor(o.ceilingMinor);
  if (ceil < MIN_DAILY_BUDGET_MINOR) return { ok: false, reason: "The daily ceiling is below Meta's minimum budget." };
  if ((o.campaignDailyBudgetMinor ?? 0) > 0) {
    const cur = o.campaignDailyBudgetMinor!;
    return { ok: true, totalMinor: cur, changes: cur > ceil ? [{ kind: "campaign", id: "", fromMinor: cur, toMinor: ceil }] : [] };
  }
  // The owner may have switched the campaign to a lifetime budget after consent: that can't be bounded per day either.
  if ((o.campaignLifetimeBudgetMinor ?? 0) > 0) return { ok: false, reason: "The campaign uses a lifetime budget, so its daily spend can't be bounded." };
  const active = o.adSets.filter((a) => a.active);
  if (active.some((a) => a.dailyBudgetMinor <= 0 && a.lifetimeBudgetMinor > 0)) return { ok: false, reason: "An ad set uses a lifetime budget, so its daily spend can't be bounded." };
  // An active ad set whose budget we can't read is unbounded, not free: refuse rather than count it as 0.
  if (active.some((a) => a.dailyBudgetMinor <= 0)) return { ok: false, reason: "An ad set's daily budget couldn't be read, so its spend can't be bounded." };
  const total = active.reduce((t, a) => t + a.dailyBudgetMinor, 0);
  if (total <= ceil) return { ok: true, totalMinor: total, changes: [] };
  const scaled = active.map((a) => ({ a, to: Math.max(MIN_DAILY_BUDGET_MINOR, Math.floor((a.dailyBudgetMinor * ceil) / total)) }));
  if (scaled.reduce((t, x) => t + x.to, 0) > ceil) return { ok: false, reason: "The ad sets can't fit under the daily ceiling." };
  return { ok: true, totalMinor: total, changes: scaled.filter((x) => x.to < x.a.dailyBudgetMinor).map((x) => ({ kind: "adset" as const, id: x.a.id, fromMinor: x.a.dailyBudgetMinor, toMinor: x.to })) };
}

/** Spend (minor units) on/after `fromDay` (YYYY-MM-DD) from daily rows. Days on the consent day count in full (conservative). */
export function spendSince(rows: Array<{ day: string; spendMinor: number }>, fromDay: string): number {
  return rows.reduce((t, r) => (r.day >= fromDay ? t + r.spendMinor : t), 0);
}

/** Owner-facing reason lines (the delegation's stateReason). */
export const DELEGATION_REASONS = {
  ownerPaused: "You paused this campaign in Ads Manager, so the team leaves it alone. It starts looking after it again when you turn it back on.",
  capped: "This month's ad budget is used up, so the team paused this campaign. It resumes on the 1st.",
  held: "The team paused this campaign for now.",
  unverified: "The team couldn't confirm this campaign's spend or budget with Meta, so it paused it to be safe. It resumes by itself once Meta answers.",
  gone: "This campaign no longer exists in Meta, so the team stopped looking after it.",
  accountChanged: "This campaign isn't in the ad account you authorized, so the team won't touch it.",
} as const;

/** A new delegation has its own consent timestamp. Old stop instructions never jump to another mandate. */
export function delegatedStopKey(row:{id:string;consentedAt:Date;metaCampaignId:string}) {
  return `owner-stop:${row.id}:${row.metaCampaignId}:${row.consentedAt.getTime()}`;
}
