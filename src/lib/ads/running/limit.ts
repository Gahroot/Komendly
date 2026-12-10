// Monthly spend limit for the ads Komendly runs on an owner's behalf. Pure and client-safe (no Prisma, no Next).
// Stored as AdsEvent rows (name LIMIT_EVENT, newest wins) so no schema change is needed.
import { formatMoney, fromMinorUnits, toMinorUnits } from "@/lib/ads/meta/publish-options";

/** "$88", "$88.50": whole dollars when whole, cents only when there are cents. For people, not accountants. */
export function moneyMinor(minor: number, currency: string): string {
  const major = fromMinorUnits(minor, currency);
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: currency || "USD", minimumFractionDigits: Number.isInteger(major) ? 0 : 2, maximumFractionDigits: 2 }).format(major);
  } catch {
    return `${major} ${currency}`.trim();
  }
}

export const LIMIT_EVENT = "meta_limit_set";
export const MIN_LIMIT_MAJOR = 10;
export const MAX_LIMIT_MAJOR = 10_000;

export interface MonthlyLimit {
  monthlyLimitMinor: number;
  currency: string;
  /** Ads that stopped at the limit start again when a new month begins (the owner can switch this off). */
  restartNextMonth: boolean;
}

/** Reads an AdsEvent `props` object; null when it isn't a usable limit. */
export function parseLimitProps(props: unknown): MonthlyLimit | null {
  const p = props as { monthlyLimitMinor?: unknown; currency?: unknown; restartNextMonth?: unknown } | null;
  const minor = typeof p?.monthlyLimitMinor === "number" ? Math.round(p.monthlyLimitMinor) : NaN;
  if (!Number.isFinite(minor) || minor <= 0) return null;
  return {
    monthlyLimitMinor: minor,
    currency: typeof p?.currency === "string" && /^[A-Z]{3}$/.test(p.currency) ? p.currency : "USD",
    restartNextMonth: p?.restartNextMonth !== false,
  };
}

export type LimitInput = { ok: true; minor: number } | { ok: false; error: string };

/** The owner types dollars (major units). Whole numbers only, so nobody wonders what $149.5 means. */
export function validateLimitMajor(major: unknown, currency: string): LimitInput {
  const n = typeof major === "number" ? major : typeof major === "string" && major.trim() !== "" ? Number(major) : NaN;
  if (!Number.isFinite(n) || n <= 0) return { ok: false, error: "Type the most you want to spend in a month, as a number." };
  if (!Number.isInteger(n)) return { ok: false, error: "Use a whole number, like 150." };
  if (n < MIN_LIMIT_MAJOR) return { ok: false, error: `The smallest monthly limit is ${formatMoney(MIN_LIMIT_MAJOR, currency)}.` };
  if (n > MAX_LIMIT_MAJOR) return { ok: false, error: `The biggest monthly limit is ${formatMoney(MAX_LIMIT_MAJOR, currency)}. Write to us if you need more.` };
  return { ok: true, minor: toMinorUnits(n, currency) };
}

/** Prefill for the publish flow: what the daily budgets add up to over a 30-day month, rounded up to a clean number. */
export function suggestedMonthlyLimitMajor(dailyMajor: number, adSets: number): number {
  const raw = Math.max(0, dailyMajor) * Math.max(1, adSets) * 30;
  const step = raw >= 1000 ? 50 : 10;
  return Math.min(MAX_LIMIT_MAJOR, Math.max(MIN_LIMIT_MAJOR, Math.ceil(raw / step) * step));
}

/** Limit recorded when a publish request carries none (API/CLI callers): the daily budgets over a month. */
export function defaultLimitMinor(dailyBudgetMinor: number, adSets: number, currency: string): number {
  const major = suggestedMonthlyLimitMajor(fromMinorUnits(dailyBudgetMinor, currency), adSets);
  return toMinorUnits(major, currency);
}

export type LimitLevel = "ok" | "near" | "reached";
export interface LimitStatus { pct: number; remainingMinor: number; level: LimitLevel }

/** near = 80% or more used; reached = all of it used. */
export function limitStatus(limitMinor: number, spentMinor: number): LimitStatus {
  const limit = Math.max(1, limitMinor);
  const spent = Math.max(0, spentMinor);
  return {
    pct: Math.min(100, Math.round((spent / limit) * 100)),
    remainingMinor: Math.max(0, limit - spent),
    level: spent >= limit ? "reached" : spent / limit >= 0.8 ? "near" : "ok",
  };
}

/** One plain line under the meter. Never promises exact spend: Meta reports spend with a delay. */
export function limitLine(i: { limitMinor: number; spentMinor: number; currency: string; monthLabel: string }): string {
  const s = limitStatus(i.limitMinor, i.spentMinor);
  const money = (m: number) => moneyMinor(m, i.currency);
  if (s.level === "reached") return `You've reached your ${money(i.limitMinor)} limit for ${i.monthLabel}. Your ads are stopped.`;
  if (s.level === "near") return `${money(s.remainingMinor)} left of your ${money(i.limitMinor)} limit for ${i.monthLabel}. Your ads stop when it runs out.`;
  return `${money(s.remainingMinor)} left of your ${money(i.limitMinor)} limit for ${i.monthLabel}.`;
}

/** Days left in the month, counting today (UTC, like monthKey). 31 Dec -> 1. */
export function daysLeftInMonth(now: Date): number {
  const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  return last - now.getUTCDate() + 1;
}

/** "That's about $6 a day for the 14 days left." Plain arithmetic on what is left, not a forecast. Null when there is nothing useful to say. */
export function paceLine(remainingMinor: number, daysLeft: number, currency: string): string | null {
  if (remainingMinor <= 0 || daysLeft < 1) return null;
  const perDay = Math.round(fromMinorUnits(remainingMinor, currency) / daysLeft); // whole dollars: "about" is the point
  if (perDay < 1) return null;
  return `That's about ${moneyMinor(toMinorUnits(perDay, currency), currency)} a day for the ${daysLeft === 1 ? "last day" : `${daysLeft} days left`}.`;
}

/** Calendar month key in UTC-agnostic form: "2026-12". The cron compares keys, so any consistent clock works. */
export function monthKey(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
