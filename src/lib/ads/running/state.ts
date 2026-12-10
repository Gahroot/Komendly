// Pure rules for the "Running ads" page and the limit cron: campaign state, plain-words headline, and what the cron should do.
import type { CampaignState, RunningCampaign, RunningTotals } from "./contracts";
import { moneyMinor, type MonthlyLimit } from "./limit";

/** Meta effective_status of a campaign -> what the owner sees. `stoppedByLimit` = our last action on it was a limit stop. */
export function campaignState(effectiveStatus: string | null | undefined, stoppedByLimit: boolean): CampaignState {
  switch ((effectiveStatus ?? "").toUpperCase()) {
    case "ACTIVE": return "running";
    case "PAUSED": case "CAMPAIGN_PAUSED": return stoppedByLimit ? "paused_by_limit" : "paused";
    case "IN_PROCESS": return "starting";
    case "PENDING_REVIEW": case "PREAPPROVED": return "in_review";
    case "WITH_ISSUES": case "DISAPPROVED": return "problem";
    case "DELETED": case "ARCHIVED": return "ended";
    default: return "problem";
  }
}

export const STATE_LABEL: Record<CampaignState, string> = {
  running: "Running", starting: "Turning on", in_review: "Facebook is checking it", paused: "Paused",
  paused_by_limit: "Stopped at your limit", problem: "Needs a look", ended: "Ended", unknown: "Can't check right now",
};

/** Pause is for anything that spends or is about to; "Turn back on" for paused ones. Ended campaigns have neither. */
export const canPauseState = (s: CampaignState): boolean => s === "running" || s === "starting" || s === "in_review" || s === "problem";
export const canResumeState = (s: CampaignState): boolean => s === "paused" || s === "paused_by_limit";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The one sentence on top. Counts come from Meta; nothing is promised or estimated. */
export function headlineFor(i: { campaigns: Pick<RunningCampaign, "state">[]; totals: RunningTotals; currency: string; monthLabel: string; readError: boolean }): string {
  if (!i.campaigns.length) return "Nothing is running yet.";
  if (i.readError) return "We couldn't reach Facebook just now. Your ads are not affected.";
  const t = i.totals;
  const running = i.campaigns.some((c) => c.state === "running" || c.state === "starting" || c.state === "in_review");
  if (t.sales > 0) return `In ${i.monthLabel}, Facebook counted ${plural(t.sales, "sale")} from your ads, worth ${moneyMinor(t.salesValueMinor, i.currency)}.`;
  if (t.leads > 0) return `In ${i.monthLabel}, your ads brought ${plural(t.leads, "lead")}.`;
  if (!running) return "Your ads are paused.";
  if (t.spentMinor <= 0) return "Your ads are on. Facebook can take a day to show the first results.";
  return `Your ads have spent ${moneyMinor(t.spentMinor, i.currency)} in ${i.monthLabel}. No sales counted yet.`;
}

// ---------- the limit cron: what to do for one workspace ----------

export interface CronCampaign {
  campaignId: string;
  /** Meta effective_status. */
  effectiveStatus: string;
  /** Our newest action on this campaign: a limit stop (with its month), or the owner's own pause/resume. */
  last: { kind: "capped"; month: string } | { kind: "owner" } | { kind: "uncapped" } | null;
}
export type CronAction = { type: "pause"; campaignId: string } | { type: "resume"; campaignId: string };

/**
 * Month-to-date spend over the limit -> pause everything still running. Under the limit -> restart campaigns that only stopped
 * because of the limit: in the same month that means the owner raised it (always restart); from an earlier month it is a new
 * month (restart only if the owner left "start again next month" on). Campaigns the owner paused themselves are never touched.
 */
export function decideLimitActions(i: { limit: MonthlyLimit; monthSpentMinor: number; month: string; campaigns: CronCampaign[] }): CronAction[] {
  const reached = i.monthSpentMinor >= i.limit.monthlyLimitMinor;
  const out: CronAction[] = [];
  for (const c of i.campaigns) {
    const status = c.effectiveStatus.toUpperCase();
    if (reached) {
      if (status === "ACTIVE" || status === "IN_PROCESS" || status === "PENDING_REVIEW" || status === "WITH_ISSUES") out.push({ type: "pause", campaignId: c.campaignId });
      continue;
    }
    if (status !== "PAUSED" && status !== "CAMPAIGN_PAUSED") continue;
    if (c.last?.kind !== "capped") continue;
    if (c.last.month === i.month || i.limit.restartNextMonth) out.push({ type: "resume", campaignId: c.campaignId });
  }
  return out;
}
