// Types for the "Running ads" page (/ads/running) and its API. Client-safe.
import type { LimitLevel } from "./limit";

/** What an owner sees per campaign. `starting` = Meta is still switching it on; `in_review` = Meta is checking the ads. */
export type CampaignState = "running" | "starting" | "in_review" | "paused" | "paused_by_limit" | "problem" | "ended" | "unknown";

export interface RunningCampaign {
  campaignId: string;
  name: string;
  state: CampaignState;
  /** Published ad rows (ad x size) in this campaign. */
  ads: number;
  adSets: number;
  /** Daily budget per ad set (minor units) as set when publishing; null when unknown. */
  dailyBudgetMinor: number | null;
  /** This month, from Meta (minor units). Null when Meta could not be read. */
  spentMinor: number | null;
  sales: number;
  salesValueMinor: number;
  leads: number;
  adsManagerUrl: string | null;
  /** The newest Komendly ad headline in the campaign, so a card says more than a date. */
  headline: string | null;
  /** True when Growth Autopilot (/ads/team) operates this campaign autonomously. */
  teamManaged?: boolean;
}

export interface RunningLimit {
  monthlyLimitMinor: number;
  restartNextMonth: boolean;
  /** Month to date across the ads Komendly runs for this owner. Null when Meta could not be read (then pct 0, level ok: don't draw a meter). */
  spentMinor: number | null;
  pct: number;
  remainingMinor: number;
  level: LimitLevel;
}

export interface RunningTotals { spentMinor: number; sales: number; salesValueMinor: number; leads: number }

export type RunningView =
  | { access: "upgrade" }
  | {
      access: "ok";
      connected: boolean;
      /** The Facebook login expired or was revoked: show the reconnect banner. */
      reconnect: boolean;
      currency: string;
      /** "December" */
      monthLabel: string;
      /** Days left in this month, counting today. */
      daysLeft: number;
      /** Null until the owner sets one (every new publish records one). */
      limit: RunningLimit | null;
      /** Growth Autopilot's authorized monthly cap when the workspace has a team-managed campaign. */
      teamLimit?: { monthlyLimitMinor: number; currency: string };
      /** A limit to prefill when none is set yet. */
      suggestedLimitMajor: number;
      totals: RunningTotals;
      campaigns: RunningCampaign[];
      /** Meta could not be read right now (not the same as "no results"). */
      readError: string | null;
      /** "Turn back on" needs the meta_activate flag. */
      canResume: boolean;
    };

export const RUNNING_PATH = "/ads/running";
