// Usage boosts (pure): like a partial usage reset. At real moments a subscriber gets 25/50/100% of their plan's
// monthly credits as BONUS credits that expire (default 14 days), so they always get more than they pay for.
// Caps: max 1 boost per customer per 14 days; max 100% of the monthly credits per billing month; one boost per moment
// per billing month. Granted as CreditLedger offer_bonus with expiresAt (engine/src/subsuccess/boosts.ts); the expiry
// sweep removes only the unused remainder (spending draws expiring bonus credits first, never plan/paid credits).
import type { HealthBand } from "./health";

export type BoostMoment = "heavy_user_limit" | "weekly_short" | "pre_renewal" | "quiet_week";
export const BOOST_CAPS = { minGapDays: 14, maxPctPerPeriod: 100, expiryDays: 14, minPct: 25, lowBalanceShare: 0.1 } as const;
/** Ledger stripeRef prefix + note (matched in queries; don't reword). */
export const BOOST_REF_PREFIX = "ssboost:";
export const BOOST_NOTE = "success boost";
export const BOOST_EXPIRE_NOTE = "success boost credits expired";
const DAY = 86_400_000;

export interface BoostInput {
  now: Date;
  monthlyCredits: number;
  band: HealthBand;
  balance: number;
  keptSincePaid: number;
  periodStart: Date;
  renewsAt: Date | null;
  lastActiveAt: Date | null;
  /** Latest weekly drop finished short and the always-full pass can't fill it (remakes used up). */
  weeklyShortFinal: boolean;
  boosts: { at: Date; pct: number; moment: BoostMoment }[];
}
export interface BoostDecision { moment: BoostMoment; pct: number; credits: number; expiresAt: Date; key: string; reason: string }
export interface BoostResult { boost: BoostDecision | null; why: string }

export function decideBoost(i: BoostInput): BoostResult {
  const t = i.now.getTime();
  if (i.monthlyCredits <= 0) return { boost: null, why: "plan has no monthly credits" };
  const last = Math.max(0, ...i.boosts.map((b) => b.at.getTime()));
  if (last && t - last < BOOST_CAPS.minGapDays * DAY) return { boost: null, why: `last boost ${new Date(last).toISOString().slice(0, 10)} (< ${BOOST_CAPS.minGapDays} days ago)` };
  const inPeriod = i.boosts.filter((b) => b.at.getTime() >= i.periodStart.getTime());
  const left = BOOST_CAPS.maxPctPerPeriod - inPeriod.reduce((n, b) => n + b.pct, 0);
  const done = new Set(inPeriod.map((b) => b.moment));
  const moments: { moment: BoostMoment; pct: number; reason: string; ok: boolean }[] = [
    { moment: "heavy_user_limit", pct: 50, ok: i.keptSincePaid > 0 && i.balance < i.monthlyCredits * BOOST_CAPS.lowBalanceShare, reason: `Uses the ads and is down to ${i.balance} credits (< ${BOOST_CAPS.lowBalanceShare * 100}% of the monthly ${i.monthlyCredits}).` },
    { moment: "weekly_short", pct: 25, ok: i.weeklyShortFinal, reason: "This week's drop came out short and could not be filled by re-renders." },
    { moment: "pre_renewal", pct: i.band === "healthy" ? 25 : 50, ok: Boolean(i.renewsAt && (i.renewsAt.getTime() - t) / DAY >= 3 && (i.renewsAt.getTime() - t) / DAY <= 7), reason: "Renewal is 3-7 days away: a thank-you boost to use before and after it renews." },
    { moment: "quiet_week", pct: 25, ok: Boolean(i.lastActiveAt && (t - i.lastActiveAt.getTime()) / DAY >= 7), reason: "Quiet for a week: a reason to come back and make something new." },
  ];
  for (const m of moments) {
    if (!m.ok || done.has(m.moment)) continue;
    const pct = Math.min(m.pct, left);
    if (pct < BOOST_CAPS.minPct) return { boost: null, why: `monthly boost cap reached (${BOOST_CAPS.maxPctPerPeriod - left}% given this billing month)` };
    return {
      boost: { moment: m.moment, pct, credits: Math.round((i.monthlyCredits * pct) / 100), expiresAt: new Date(t + BOOST_CAPS.expiryDays * DAY), key: `${m.moment}:${i.periodStart.toISOString().slice(0, 10)}`, reason: m.reason },
      why: m.reason,
    };
  }
  return { boost: null, why: "no boost moment right now (not low on credits, no short weekly drop, renewal not 3-7 days away, not quiet for a week)" };
}

export const boostRef = (workspaceId: string, key: string): string => `${BOOST_REF_PREFIX}${workspaceId}:${key}`;
export const boostNote = (pct: number, moment: BoostMoment): string => `${BOOST_NOTE} (${pct}% of plan, ${moment})`;

/** Parse pct/moment back out of a boost ledger note (boostNote). */
export function parseBoostNote(note: string | null | undefined): { pct: number; moment: BoostMoment } | null {
  const m = /^success boost \((\d+)% of plan, (\w+)\)$/.exec(note ?? "");
  return m ? { pct: Number(m[1]), moment: m[2] as BoostMoment } : null;
}

export interface BoostRequest { workspaceId: string; key: string; moment: BoostMoment; pct: number; credits: number; expiresAt: Date }
/**
 * Executor re-check (pure): the request must match the rules exactly, whatever the engine sent.
 * grants = this workspace's earlier boost ledger grants; periodStart = latest plan-credit grant.
 */
export function boostRequestAllowed(r: BoostRequest, x: { now: Date; paying: boolean; monthlyCredits: number; periodStart: Date; grants: { at: Date; credits: number }[] }): { ok: true } | { ok: false; reason: string } {
  const t = x.now.getTime();
  if (!x.paying) return { ok: false, reason: "not a paying subscriber" };
  if (![25, 50, 100].includes(r.pct)) return { ok: false, reason: `bad pct ${r.pct}` };
  if (!Number.isInteger(r.credits) || r.credits <= 0 || r.credits !== Math.round((x.monthlyCredits * r.pct) / 100)) return { ok: false, reason: `credits ${r.credits} != ${r.pct}% of ${x.monthlyCredits}` };
  const life = r.expiresAt.getTime() - t;
  if (!(life > 0 && life <= (BOOST_CAPS.expiryDays + 1) * DAY)) return { ok: false, reason: "bad expiry" };
  const last = Math.max(0, ...x.grants.map((g) => g.at.getTime()));
  if (last && t - last < BOOST_CAPS.minGapDays * DAY) return { ok: false, reason: "a boost was granted in the last 14 days" };
  const inPeriod = x.grants.filter((g) => g.at.getTime() >= x.periodStart.getTime()).reduce((n, g) => n + g.credits, 0);
  if (inPeriod + r.credits > (x.monthlyCredits * BOOST_CAPS.maxPctPerPeriod) / 100) return { ok: false, reason: "monthly boost cap (100% of plan credits) reached" };
  return { ok: true };
}
