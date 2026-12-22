// Captain Ozzy's hard daily MAXIMUM on campaigns the team runs for a self-managing owner (src/lib/captain/contracts.ts
// hardDailyPlan). Pure TS + zod: the engine copies src/lib/ads/team/ (and src/lib/captain/).
//
// Records are AdsEvent rows (name CAPTAIN_DAILY_MAX_EVENT, props CaptainDailyMax), written ONLY by the Captain approve route
// (src/lib/captain/server.ts) after the owner's click. The engine (engine/src/jobs/team-ops.ts, team-delegation.ts) reads them:
//   - the daily budget it sets is <= floor(max / 1.75) (Meta may overspend a daily budget by 75%),
//   - a campaign Captain launched fresh gets a Meta campaign spending limit <= max x days (backstop),
//   - a monitor pauses the campaign when today's MEASURED spend (account time zone) reaches the max; unknown spend holds it.
// A workspace that may only self-manage (Ad Department, not the team plan) is operated ONLY while Captain governs its mandate.
import { z } from "zod";
import { META_DAILY_FLEX } from "../../captain/contracts";
import { canSelfManage, hasTeam, type PlanCheckWorkspace } from "../billing-config";

export const CAPTAIN_DAILY_MAX_EVENT = "captain_daily_max";
/**
 * MarketingMandate.termsVersion written when the owner approved Captain's "turn these ads back on" card and no mandate existed:
 * an AUDIT LABEL only (which consent created the mandate). Behaviour comes from isSalesOnlyMandate below: the mandate is created
 * with launchedAt set and campaignId null, so the engine never launches a lead campaign for it and only watches the delegated
 * campaigns (each under its own Captain daily max, and the mandate's monthly limit).
 */
export const CAPTAIN_MONITOR_TERMS = "captain-monitor-v1";

export const captainDailyMaxSchema = z.object({
  v: z.literal(1),
  /** "mandate" = the team's own lead campaign (a Captain launch); "campaign" = one delegated existing campaign. */
  scope: z.enum(["mandate", "campaign"]),
  adAccountId: z.string().min(1),
  /** Set for scope "campaign". */
  metaCampaignId: z.string().regex(/^\d{1,30}$/).nullable(),
  dailyMaxMinor: z.number().int().positive(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  /** Meta campaign spending limit (lifetime) for a campaign Captain launched fresh: max x days. Null = no backstop to set. */
  totalCapMinor: z.number().int().positive().nullable(),
  proposalId: z.string(),
  setByUserId: z.string(),
  at: z.string(),
});
export type CaptainDailyMax = z.infer<typeof captainDailyMaxSchema>;

export interface CaptainMaxima {
  mandate: CaptainDailyMax | null;
  /** metaCampaignId -> newest record. */
  campaigns: Map<string, CaptainDailyMax>;
}
export const NO_CAPTAIN_MAXIMA: CaptainMaxima = { mandate: null, campaigns: new Map() };

const stripAct = (id: string) => id.replace(/^act_/, "");

/** Newest record per target wins (props newest first). Records for another ad account or currency don't apply. */
export function foldCaptainMaxima(propsNewestFirst: ReadonlyArray<unknown>, adAccountId: string, currency: string): CaptainMaxima {
  const out: CaptainMaxima = { mandate: null, campaigns: new Map() };
  const seen = new Set<string>();
  for (const raw of propsNewestFirst) {
    const p = captainDailyMaxSchema.safeParse(raw);
    if (!p.success) continue;
    const r = p.data;
    const key = r.scope === "mandate" ? "mandate" : `c:${r.metaCampaignId ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (stripAct(r.adAccountId) !== stripAct(adAccountId) || r.currency !== currency) continue;
    if (r.scope === "mandate") out.mandate = r;
    else if (r.metaCampaignId) out.campaigns.set(r.metaCampaignId, r);
  }
  return out;
}

/** The daily budget that keeps Meta's documented worst case (budget x 1.75) at or under the max. */
export function captainDailyBudgetMinor(dailyMaxMinor: number): number {
  return Math.floor(dailyMaxMinor / META_DAILY_FLEX);
}

/** Split a total daily budget over n ad sets without going over it (each >= 100). Null = can't fit. */
export function splitWithin(totalMinor: number, n: number): number[] | null {
  if (n <= 0) return [];
  const each = Math.floor(totalMinor / n);
  return each >= 100 ? Array.from({ length: n }, () => each) : null;
}

const MAX_CURRENCY_FMTS = new Map<string, Intl.NumberFormat>();
const MAX_CURRENCY_FMTS_MAX = 64;

/** Owner-facing reason when the monitor pauses at the max. Stable per max (state changes, and emails, happen once). */
export function dailyMaxReachedReason(dailyMaxMinor: number, currency: string): string {
  let fmt = MAX_CURRENCY_FMTS.get(currency);
  if (!fmt) {
    fmt = new Intl.NumberFormat("en-US", { style: "currency", currency });
    if (MAX_CURRENCY_FMTS.size >= MAX_CURRENCY_FMTS_MAX) {
      const oldest = MAX_CURRENCY_FMTS.keys().next().value;
      if (oldest !== undefined) MAX_CURRENCY_FMTS.delete(oldest);
    }
    MAX_CURRENCY_FMTS.set(currency, fmt);
  }
  const amount = fmt.format(dailyMaxMinor / 100);
  return `Today's measured spend reached your hard daily maximum of ${amount}, so I paused this campaign. It starts again tomorrow (ad account time zone).`;
}

/**
 * May the engine operate this workspace's campaigns? The team plan always may (unchanged); a self-managing plan (Ad Department)
 * only while Captain governs the mandate (the owner approved it in chat with a hard daily maximum).
 */
export function managementAllowed(ws: PlanCheckWorkspace, captainGoverned: boolean): boolean {
  return hasTeam(ws) || (captainGoverned && canSelfManage(ws));
}

/**
 * A mandate Captain created for a SALES launch or a "turn these ads back on" approval (src/lib/captain/server.ts): it carries the
 * owner's authorization and monthly limit for the campaigns handed to the team, has no lead campaign of its own and must never launch one
 * (launchedAt is set at creation, campaignId stays null). A lead mandate only gets launchedAt after its campaign exists.
 */
export function isSalesOnlyMandate(m: { launchedAt: Date | string | null; campaignId: string | null }): boolean {
  return !!m.launchedAt && !m.campaignId;
}

/** Does Captain govern this mandate? Its own daily maximum, or (sales-only mandate) a daily maximum on a campaign it handed over. */
export function captainGoverns(m: { launchedAt: Date | string | null; campaignId: string | null }, maxima: CaptainMaxima): boolean {
  return !!maxima.mandate || (isSalesOnlyMandate(m) && maxima.campaigns.size > 0);
}
