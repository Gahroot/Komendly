// Owner-facing number formatting for Captain blocks and tool results. Money is minor units + ISO currency.
import { formatMoney, supportsTwoDecimals } from "../../../src/lib/ads/team/contracts";

export function money(minor: number, currency: string): string {
  if (!supportsTwoDecimals(currency)) return `${minor.toLocaleString("en-US")} ${currency}`;
  return formatMoney(minor, currency);
}
export const count = (n: number) => n.toLocaleString("en-US");
export const pct = (ratio: number) => `${(ratio * 100).toFixed(ratio * 100 >= 10 ? 0 : 1)}%`;

/** "+12% vs previous 16 days"; null when there is nothing honest to say (no earlier value). */
export function delta(cur: number, prev: number | null | undefined, days: number): { text: string; change: number } | null {
  if (prev === null || prev === undefined) return null;
  if (prev === 0) return cur === 0 ? { text: `same as previous ${days} days`, change: 0 } : { text: `up from none in the previous ${days} days`, change: 1 };
  const change = (cur - prev) / prev;
  const r = Math.round(change * 100);
  return { text: `${r >= 0 ? "+" : ""}${r}% vs previous ${days} days`, change };
}

export const daysBetween = (since: string, until: string) => Math.round((Date.parse(`${until}T00:00:00Z`) - Date.parse(`${since}T00:00:00Z`)) / 86_400_000) + 1;
export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
