// Words and numbers for the Running ads screen. Pure, client-safe: the component only lays them out.
import type { RunningCampaign, RunningTotals } from "./contracts";
import { moneyMinor } from "./limit";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export interface Tile { label: string; value: string }

/** Up to three big numbers: spent, what it brought (sales, else leads), and what each cost. Nothing is invented: a tile with no data is left out. */
export function numberTiles(t: RunningTotals, currency: string, readOk: boolean): Tile[] {
  if (!readOk) return [];
  const tiles: Tile[] = [{ label: "Spent this month", value: moneyMinor(t.spentMinor, currency) }];
  if (t.sales > 0) {
    tiles.push({ label: t.sales === 1 ? "Sale" : "Sales", value: String(t.sales) });
    tiles.push({ label: "Cost per sale", value: moneyMinor(Math.round(t.spentMinor / t.sales), currency) });
  } else if (t.leads > 0) {
    tiles.push({ label: t.leads === 1 ? "Lead" : "Leads", value: String(t.leads) });
    tiles.push({ label: "Cost per lead", value: moneyMinor(Math.round(t.spentMinor / t.leads), currency) });
  }
  return tiles;
}

/** "Spent $12 this month · 2 sales worth $38". Unknown spend says so instead of showing $0. */
export function campaignLine(c: RunningCampaign, currency: string): string {
  if (c.spentMinor === null) return "We can't read this campaign's numbers right now.";
  const parts = [`Spent ${moneyMinor(c.spentMinor, currency)} this month`];
  if (c.sales > 0) parts.push(`${plural(c.sales, "sale")} worth ${moneyMinor(c.salesValueMinor, currency)}`);
  else if (c.leads > 0) parts.push(plural(c.leads, "lead"));
  return parts.join(" · ");
}

/** "Up to $10 a day": the daily budgets of its ad sets added together (what Meta may spend per day, not what it will). */
export function budgetLine(c: RunningCampaign, currency: string): string | null {
  if (!c.dailyBudgetMinor || c.adSets < 1) return null;
  return `Up to ${moneyMinor(c.dailyBudgetMinor * c.adSets, currency)} a day`;
}

/** What the one button on a campaign card does, and whether it is allowed. */
export function cardAction(c: RunningCampaign, o: { canResume: boolean; limitReached: boolean }): { kind: "pause" } | { kind: "resume"; disabledReason: string | null } | { kind: "team" } | null {
  switch (c.state) {
    case "running": case "starting": case "in_review": case "problem": case "unknown": return { kind: "pause" }; // unknown: we could not read it, but stopping spend must still be one tap away
    case "paused": case "paused_by_limit":
      if (c.teamManaged) return { kind: "team" };
      if (!o.canResume) return null;
      return { kind: "resume", disabledReason: o.limitReached ? "Raise your monthly limit to turn this back on." : null };
    default: return null;
  }
}
