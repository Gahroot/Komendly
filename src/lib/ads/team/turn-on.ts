// Captain "turn my existing ads back on" planner. Pure TS (the engine copies src/lib/ads/team/): the engine plans the card from a
// Meta read, the web approve route plans again from a fresh read and refuses unless both plans are identical.
//
// Rules (fail closed):
//  - The owner's hard daily maximum is split equally over the campaigns (each campaign's share is its own Captain daily max,
//    which the team monitor enforces on MEASURED spend, any objective). Budget set on Meta = floor(share / 1.75) (Meta may
//    overspend a daily budget by up to 75%), at the level that holds the budget: the campaign (Advantage campaign budget) or,
//    split equally, each ad set that holds a chosen ad.
//  - Lifetime budgets, unreadable budgets, budgets under Meta's minimum, deleted/archived objects, chosen ads that Meta
//    disapproved or that aren't in the campaign: refused.
//  - Inside the turned-on campaign only the chosen ads and their ad sets run: every other active ad set / ad there is paused.
import type { CampaignTree } from "../meta/core/live";
import { captainDailyBudgetMinor } from "./captain-max";
import { MIN_DAILY_BUDGET_MINOR } from "./delegation";

const BAD_AD = new Set(["DISAPPROVED", "WITH_ISSUES", "DELETED", "ARCHIVED", "ADSET_DELETED", "CAMPAIGN_DELETED"]);
const GONE = new Set(["DELETED", "ARCHIVED"]);
const stripAct = (id: string | null | undefined) => (id ?? "").replace(/^act_/, "");

export interface Named { id: string; name: string }
export interface TurnOnBudget { level: "campaign" | "adset"; id: string; name: string; fromMinor: number; toMinor: number }
export interface TurnOnCampaignPlan {
  campaignId: string; campaignName: string; objective: string | null;
  /** This campaign's share of the owner's hard daily maximum (its Captain daily max). */
  shareMaxMinor: number;
  budgetLevel: "campaign" | "adset";
  budgets: TurnOnBudget[];
  /** Chosen ads (stay / turn ON) and the ad sets that hold them. */
  run: { adSets: Named[]; ads: Named[] };
  /** Currently active ad sets / ads in this campaign that are paused so only the chosen ads run. */
  pause: { adSets: Named[]; ads: Named[] };
  /** Ads in the chosen ad sets that are already paused and stay paused. */
  stayPaused: Named[];
}
export type TurnOnPlan = { ok: true; dailyMaxMinor: number; campaigns: TurnOnCampaignPlan[] } | { ok: false; reason: string };

/** Equal split of a total, rounded down (never above the total). */
export function shareOf(totalMinor: number, n: number): number {
  return n > 0 ? Math.floor(totalMinor / n) : 0;
}

export function planTurnOn(trees: readonly CampaignTree[], want: ReadonlyArray<{ metaCampaignId: string; adIds: readonly string[] }>, dailyMaxMinor: number, adAccountId: string): TurnOnPlan {
  if (!want.length) return { ok: false, reason: "Name at least one ad to turn on." };
  if (new Set(want.map((w) => w.metaCampaignId)).size !== want.length) return { ok: false, reason: "The same campaign is listed twice." };
  const share = shareOf(dailyMaxMinor, want.length);
  const campaignBudget = captainDailyBudgetMinor(share);
  if (campaignBudget < MIN_DAILY_BUDGET_MINOR) return { ok: false, reason: "The daily maximum is too small to split over these campaigns (Meta's minimum daily budget is 1.00 per budget). Turn on fewer campaigns or raise the daily maximum." };
  const out: TurnOnCampaignPlan[] = [];
  for (const w of want) {
    const t = trees.find((x) => x.campaign.id === w.metaCampaignId);
    if (!t) return { ok: false, reason: `I couldn't read campaign #${w.metaCampaignId} from Meta.` };
    const c = t.campaign;
    const label = `"${c.name || c.id}"`;
    if (!c.accountId || stripAct(c.accountId) !== stripAct(adAccountId)) return { ok: false, reason: `Campaign ${label} isn't in the connected ad account.` };
    if (GONE.has(c.status)) return { ok: false, reason: `Campaign ${label} is ${c.status.toLowerCase()} on Meta.` };
    if ((c.lifetimeBudgetMinor ?? 0) > 0) return { ok: false, reason: `Campaign ${label} uses a lifetime budget, so its daily spend can't be held to your daily maximum. Switch it to a daily budget in Ads Manager first.` };
    const ids = [...new Set(w.adIds)];
    const ads = ids.map((id) => t.ads.find((a) => a.id === id));
    const missing = ids.filter((_, i) => !ads[i]);
    if (missing.length) return { ok: false, reason: `Ad${missing.length === 1 ? "" : "s"} #${missing.join(", #")} ${missing.length === 1 ? "isn't" : "aren't"} in campaign ${label}.` };
    for (const a of ads) {
      if (BAD_AD.has(a!.effectiveStatus) || GONE.has(a!.status)) return { ok: false, reason: `Ad "${a!.name || a!.id}" can't run: Meta shows it as ${a!.effectiveStatus.toLowerCase().replace(/_/g, " ")}.` };
      if (!a!.adSetId) return { ok: false, reason: `I couldn't tell which ad set holds ad "${a!.name || a!.id}".` };
    }
    const chosenSetIds = [...new Set(ads.map((a) => a!.adSetId!))];
    const chosenSets = chosenSetIds.map((id) => t.adSets.find((s) => s.id === id));
    if (chosenSets.some((s) => !s)) return { ok: false, reason: `I couldn't read every ad set of campaign ${label}.` };
    for (const s of chosenSets) if (GONE.has(s!.status)) return { ok: false, reason: `Ad set "${s!.name || s!.id}" is ${s!.status.toLowerCase()} on Meta.` };
    let budgets: TurnOnBudget[];
    let level: "campaign" | "adset";
    if ((c.dailyBudgetMinor ?? 0) > 0) {
      level = "campaign";
      budgets = [{ level, id: c.id, name: c.name, fromMinor: c.dailyBudgetMinor!, toMinor: campaignBudget }];
    } else {
      level = "adset";
      for (const s of chosenSets) {
        if (s!.lifetimeBudgetMinor > 0) return { ok: false, reason: `Ad set "${s!.name || s!.id}" uses a lifetime budget, so its daily spend can't be held to your daily maximum.` };
        if (s!.dailyBudgetMinor <= 0) return { ok: false, reason: `Ad set "${s!.name || s!.id}" has no daily budget I can read, so I can't set it safely.` };
      }
      const each = shareOf(campaignBudget, chosenSets.length);
      if (each < MIN_DAILY_BUDGET_MINOR) return { ok: false, reason: `Split over ${chosenSets.length} ad sets, each would get less than Meta's minimum daily budget. Pick ads from fewer ad sets.` };
      budgets = chosenSets.map((s) => ({ level: "adset" as const, id: s!.id, name: s!.name, fromMinor: s!.dailyBudgetMinor, toMinor: each }));
    }
    const chosen = new Set(ids);
    const chosenSetSet = new Set(chosenSetIds);
    out.push({
      campaignId: c.id, campaignName: c.name, objective: c.objective, shareMaxMinor: share, budgetLevel: level, budgets,
      run: { adSets: chosenSets.map((s) => ({ id: s!.id, name: s!.name })), ads: ads.map((a) => ({ id: a!.id, name: a!.name })) },
      pause: {
        adSets: t.adSets.filter((s) => !chosenSetSet.has(s.id) && s.status === "ACTIVE").map((s) => ({ id: s.id, name: s.name })),
        ads: t.ads.filter((a) => !chosen.has(a.id) && a.adSetId && chosenSetSet.has(a.adSetId) && a.status === "ACTIVE").map((a) => ({ id: a.id, name: a.name })),
      },
      stayPaused: t.ads.filter((a) => !chosen.has(a.id) && a.adSetId && chosenSetSet.has(a.adSetId) && a.status !== "ACTIVE" && !GONE.has(a.status)).map((a) => ({ id: a.id, name: a.name })),
    });
  }
  return { ok: true, dailyMaxMinor, campaigns: out };
}

/** What must match between the card and the fresh plan at approve time (ids + budgets + statuses to write). */
export function turnOnFingerprint(p: Extract<TurnOnPlan, { ok: true }>): string {
  return JSON.stringify(p.campaigns.map((c) => ({
    c: c.campaignId, m: c.shareMaxMinor, l: c.budgetLevel, b: c.budgets.map((b) => [b.id, b.toMinor]),
    r: [c.run.adSets.map((x) => x.id), c.run.ads.map((x) => x.id)], p: [c.pause.adSets.map((x) => x.id), c.pause.ads.map((x) => x.id)],
  })));
}
