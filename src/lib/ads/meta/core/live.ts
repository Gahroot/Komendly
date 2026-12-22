// Live delivery state of an ad account (Captain "what's running now", turn-on/pause checks). READ-ONLY: GET requests only.
// Pure TS over GraphClient (the engine copies src/lib/ads/meta/core/).
import { GraphClient } from "./graph-publisher";
import { actId } from "./mapping";
import { MetaApiError } from "./types";
import { fetchAccountInsights, listAdSets, listAds, listCampaigns, readCampaignInfo, type MetaAdSetSummary, type MetaAdSummary, type MetaCampaignSummary } from "./team-graph";

const ID = /^\d{1,30}$/;

export type LiveLevel = "campaign" | "adset" | "ad";
export interface LiveRow {
  level: LiveLevel; id: string; name: string; status: string; effectiveStatus: string;
  campaignId: string | null; adSetId: string | null; objective: string | null;
  dailyBudgetMinor: number | null; lifetimeBudgetMinor: number | null;
  /** Today's spend (account time zone). null = Meta didn't answer: unknown, never zero. */
  todaySpendMinor: number | null;
}
export interface LiveState { rows: LiveRow[]; spendKnown: boolean; day: string }

const DAY_FMT_CACHE = new Map<string, Intl.DateTimeFormat>();
const DAY_FMT_CACHE_MAX = 128;

/** YYYY-MM-DD of `now` in a time zone (falls back to UTC on a bad zone). */
export function dayIn(now: Date, timezone: string | null | undefined): string {
  const tz = timezone || "UTC";
  try {
    let fmt = DAY_FMT_CACHE.get(tz);
    if (!fmt) {
      fmt = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
      if (DAY_FMT_CACHE.size >= DAY_FMT_CACHE_MAX) {
        const oldest = DAY_FMT_CACHE.keys().next().value;
        if (oldest !== undefined) DAY_FMT_CACHE.delete(oldest);
      }
      DAY_FMT_CACHE.set(tz, fmt);
    }
    return fmt.format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

/** Delivering right now per Meta (effective_status). */
export const isDelivering = (effectiveStatus: string) => effectiveStatus === "ACTIVE";

/**
 * Campaigns / ad sets / ads of the account with effective status, budgets and today's spend. Spend that couldn't be read is
 * null (unknown). `campaignIds` narrows to those campaigns.
 */
export async function readLiveState(graph: GraphClient, adAccountId: string, o: { level: LiveLevel; currency: string; timezone: string | null; now: Date; campaignIds?: string[]; signal?: AbortSignal }): Promise<LiveState> {
  o.campaignIds?.forEach((id) => { if (!ID.test(id)) throw new MetaApiError(`Bad campaign id ${id}`); });
  const want = o.campaignIds?.length ? new Set(o.campaignIds) : null;
  const day = dayIn(o.now, o.timezone);
  const insightsPromise = fetchAccountInsights(graph, adAccountId, { since: day, until: day, level: o.level, currency: o.currency, ...(want ? { campaignIds: [...want] } : {}) }, o.signal)
    .catch(() => null);
  const [rawCampaigns, rawAdSets, rawAds] = await Promise.all([
    listCampaigns(graph, adAccountId, o.signal),
    o.level === "campaign" ? Promise.resolve(null) : listAdSets(graph, { adAccountId }, o.signal),
    o.level === "ad" ? listAds(graph, { adAccountId }, o.signal) : Promise.resolve(null),
  ]);
  const campaigns = rawCampaigns.filter((c) => !want || want.has(c.id));
  const byCampaign = new Map(campaigns.map((c) => [c.id, c]));
  let rows: LiveRow[];
  if (o.level === "campaign") {
    rows = campaigns.map((c) => campaignRow(c));
  } else if (o.level === "adset") {
    rows = (rawAdSets ?? []).filter((a) => a.campaignId && byCampaign.has(a.campaignId)).map((a) => adSetRow(a, byCampaign.get(a.campaignId!) ?? null));
  } else {
    const sets = new Map((rawAdSets ?? []).map((a) => [a.id, a]));
    rows = (rawAds ?? []).filter((a) => a.campaignId && byCampaign.has(a.campaignId)).map((a) => adRow(a, byCampaign.get(a.campaignId!) ?? null, a.adSetId ? sets.get(a.adSetId) ?? null : null));
  }
  const ins = await insightsPromise;
  let spendKnown = false;
  if (ins) {
    const spend = new Map(ins.rows.map((r) => [r.id, r.spendMinor]));
    // Meta answered: an object with no insights row spent nothing today (measured).
    for (const r of rows) r.todaySpendMinor = spend.get(r.id) ?? 0;
    spendKnown = true;
  } else {
    for (const r of rows) r.todaySpendMinor = null;
  }
  return { rows, spendKnown, day };
}

const campaignRow = (c: MetaCampaignSummary): LiveRow => ({
  level: "campaign", id: c.id, name: c.name, status: c.status, effectiveStatus: c.effectiveStatus, campaignId: c.id, adSetId: null, objective: c.objective,
  dailyBudgetMinor: c.dailyBudgetMinor, lifetimeBudgetMinor: c.lifetimeBudgetMinor, todaySpendMinor: null,
});
const adSetRow = (a: MetaAdSetSummary, c: MetaCampaignSummary | null): LiveRow => ({
  level: "adset", id: a.id, name: a.name, status: a.status, effectiveStatus: a.effectiveStatus, campaignId: a.campaignId, adSetId: a.id, objective: c?.objective ?? null,
  dailyBudgetMinor: a.dailyBudgetMinor || null, lifetimeBudgetMinor: a.lifetimeBudgetMinor || null, todaySpendMinor: null,
});
const adRow = (a: MetaAdSummary, c: MetaCampaignSummary | null, s: MetaAdSetSummary | null): LiveRow => ({
  level: "ad", id: a.id, name: a.name, status: a.status, effectiveStatus: a.effectiveStatus, campaignId: a.campaignId, adSetId: a.adSetId, objective: c?.objective ?? null,
  dailyBudgetMinor: c?.dailyBudgetMinor ?? (s?.dailyBudgetMinor || null), lifetimeBudgetMinor: c?.lifetimeBudgetMinor ?? (s?.lifetimeBudgetMinor || null), todaySpendMinor: null,
});

/** One campaign with all its ad sets and ads (turn-on planning and read-back). */
export interface CampaignTree { campaign: MetaCampaignSummary; adSets: MetaAdSetSummary[]; ads: MetaAdSummary[] }
export async function readCampaignTree(graph: GraphClient, campaignId: string, signal?: AbortSignal): Promise<CampaignTree> {
  const campaign = await readCampaignInfo(graph, campaignId, signal);
  const [adSets, ads] = await Promise.all([listAdSets(graph, { campaignId }, signal), listAds(graph, { campaignId }, signal)]);
  return { campaign, adSets, ads };
}

/** Any campaign / ad set / ad: its level, name, account and status (pause checks). */
export interface MetaObject { id: string; level: LiveLevel; name: string; accountId: string | null; status: string; effectiveStatus: string }
export async function readObject(graph: GraphClient, id: string, level: LiveLevel, signal?: AbortSignal): Promise<MetaObject> {
  if (!ID.test(id)) throw new MetaApiError(`Bad id ${id}`);
  const r = await graph.request<{ id?: string; name?: string; account_id?: string; status?: string; effective_status?: string }>("GET", id, { fields: "id,name,account_id,status,effective_status" }, signal);
  return { id: r.id ?? id, level, name: r.name ?? "", accountId: r.account_id ?? null, status: r.status ?? "UNKNOWN", effectiveStatus: r.effective_status ?? r.status ?? "UNKNOWN" };
}

export const sameAdAccount = (x: string | null | undefined, y: string | null | undefined) => !!x && !!y && actId(x) === actId(y);
