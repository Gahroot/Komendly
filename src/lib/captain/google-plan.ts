// Captain Ozzy + Google Ads: the money rules and stored shapes shared by the engine (cards) and the web (approvals).
// Pure TS + zod: engine/Dockerfile COPYs this file.
//
// Google may spend up to TWICE an average daily budget on one day, and never more than 30.4x of it in a month
// (support.google.com/google-ads/answer/6385083). So the budget Ozzy sets is floor(the owner's daily maximum / 2): Google's own
// rule then keeps a day at or under the maximum. There is no Ozzy monitor on Google campaigns; the budget IS the safeguard.
import { z } from "zod";
import { budgetSuggestion } from "../ads/google/core/draft";
import { formatMoney, supportsTwoDecimals } from "../ads/team/contracts";

/** AdsFeatureFlag (EMERGENCY_FLAGS): Google campaigns from chat. Missing/off = Ozzy only links to the Google page and approvals are refused. */
export const CAPTAIN_GOOGLE_FLAG = "sys_ozzy_captain_google";
export const GOOGLE_DAILY_FLEX = 2;
export const GOOGLE_MONTH_DAYS = 30.4;
export const GOOGLE_CAVEAT = "Google can spend up to twice a daily budget on a busy day, and at most 30.4 times it in a month. Results are not guaranteed.";

/** AdsEvent: the daily maximum the owner approved for one Google campaign. Written only by the web approve route. */
export const CAPTAIN_GOOGLE_MAX_EVENT = "captain_google_max";
export const captainGoogleMaxSchema = z.object({
  v: z.literal(1),
  publishId: z.string().min(1),
  dailyMaxMinor: z.number().int().positive(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  proposalId: z.string(),
  setByUserId: z.string(),
  at: z.string(),
});
export type CaptainGoogleMax = z.infer<typeof captainGoogleMaxSchema>;

export interface GoogleBudgetPlan { ok: boolean; reason?: string; dailyBudgetMinor: number; worstDayMinor: number; worstMonthMinor: number }
/** The average daily budget that keeps Google's worst day at or under the owner's maximum. */
export function googleBudgetPlan(dailyMaxMinor: number, currency: string): GoogleBudgetPlan {
  const dailyBudgetMinor = Math.floor(dailyMaxMinor / GOOGLE_DAILY_FLEX);
  const base = { dailyBudgetMinor, worstDayMinor: dailyBudgetMinor * GOOGLE_DAILY_FLEX, worstMonthMinor: Math.ceil(dailyBudgetMinor * GOOGLE_MONTH_DAYS) };
  if (!supportsTwoDecimals(currency)) return { ok: false, reason: `Ozzy can't budget safely in ${currency} yet.`, ...base };
  const min = budgetSuggestion(currency).min * 100;
  if (dailyBudgetMinor < min) {
    return { ok: false, reason: `A Google campaign needs a budget of at least ${formatMoney(min, currency)} a day, so the daily maximum has to be ${formatMoney(min * GOOGLE_DAILY_FLEX, currency)} or more (Google can spend double on a busy day).`, ...base };
  }
  return { ok: true, ...base };
}

/** A start approved this recently counts as running even though Google (or our row) still says paused. */
const START_GRACE_MS = 30 * 60_000;
export interface GoogleRunningRow { id: string; serving: string }
/**
 * What Ozzy's approved Google campaigns can spend in a day (sum of their maximums). `mixed` = one is in another currency, so the
 * total is unknown and callers refuse.
 */
export function googleCommitted(propsNewestFirst: readonly unknown[], rows: readonly GoogleRunningRow[], currency: string, now: Date, exceptPublishId?: string): { dailyMinor: number; mixed: boolean } {
  const seen = new Set<string>();
  let dailyMinor = 0, mixed = false;
  for (const raw of propsNewestFirst) {
    const p = captainGoogleMaxSchema.safeParse(raw);
    if (!p.success || seen.has(p.data.publishId)) continue;
    seen.add(p.data.publishId);
    if (p.data.publishId === exceptPublishId) continue;
    const row = rows.find((r) => r.id === p.data.publishId);
    if (!row || row.serving === "removed") continue;
    if (row.serving === "paused" && now.getTime() - Date.parse(p.data.at) > START_GRACE_MS) continue;
    if (p.data.currency !== currency) mixed = true;
    else dailyMinor += p.data.dailyMaxMinor;
  }
  return { dailyMinor, mixed };
}

/** Does this much Google spend a day fit next to Ozzy's Meta campaigns, by day and by month? Null = fits, else the owner-facing reason. */
export function combinedLimitProblem(o: {
  limits: { dailyMaxMinor: number; monthlyMaxMinor: number }; currency: string;
  googleDailyMinor: number; metaDailyMinor: number; metaMonthlyLimitMinor: number | null;
}): string | null {
  const m = (n: number) => formatMoney(n, o.currency);
  const day = o.googleDailyMinor + o.metaDailyMinor;
  if (day > o.limits.dailyMaxMinor) {
    return `Together that is up to ${m(day)} a day (Google ${m(o.googleDailyMinor)}, Meta ${m(o.metaDailyMinor)}), over your approved daily maximum of ${m(o.limits.dailyMaxMinor)}.`;
  }
  const google = Math.ceil((o.googleDailyMinor / GOOGLE_DAILY_FLEX) * GOOGLE_MONTH_DAYS);
  const meta = Math.min(o.metaMonthlyLimitMinor ?? Infinity, o.metaDailyMinor * 31);
  if (google + meta > o.limits.monthlyMaxMinor) {
    return `Together that could reach ${m(google + meta)} a month (Google ${m(google)}, Meta ${m(meta)}), over your approved monthly maximum of ${m(o.limits.monthlyMaxMinor)}.`;
  }
  return null;
}

/** What a google_create card stores; the web route re-checks every field through GooglePublishSchema before anything is queued. */
export const googleCreateArgsSchema = z.object({
  /** The ad pack the campaign is kept with, and one of its finished ads (Komendly's link tags name it). */
  runId: z.string().min(1).max(64),
  adId: z.string().min(1).max(64).optional(),
  customerId: z.string().regex(/^\d{10}$/),
  finalUrl: z.string().url().max(2000),
  headlines: z.array(z.string().min(1).max(60)).min(3).max(8),
  descriptions: z.array(z.string().min(1).max(180)).min(2).max(4),
  path1: z.string().max(15),
  path2: z.string().max(15),
  keywords: z.array(z.object({ text: z.string().min(1).max(80), match: z.enum(["PHRASE", "EXACT"]) })).min(1).max(15),
  geo: z.array(z.record(z.string(), z.unknown())).min(1).max(5),
  dailyMaxMinor: z.number().int().positive(),
  dailyBudgetMinor: z.number().int().positive(),
});
export type GoogleCreateArgs = z.infer<typeof googleCreateArgsSchema>;
export const googleStateArgsSchema = z.object({ publishId: z.string().min(1).max(64), dailyMaxMinor: z.number().int().positive().optional() });
