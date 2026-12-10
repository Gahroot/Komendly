// What the "Running ads" page and the limit cron read from Meta (Marketing API, via ads_management). Framework-free.
import { GraphClient } from "@/lib/ads/meta/core/graph-publisher";
import { actId } from "@/lib/ads/meta/core/mapping";
import { toMinorUnits } from "@/lib/ads/meta/publish-options";
import { leadResults, purchaseResults, purchaseValue } from "@/lib/ads/results/insights";

export interface CampaignRead { id: string; name: string; effectiveStatus: string }

/** Names and effective statuses of campaigns (one call for up to 50 ids). A campaign Meta no longer knows is simply absent. */
export async function readCampaignStatuses(graph: GraphClient, ids: string[], signal?: AbortSignal): Promise<Map<string, CampaignRead>> {
  const out = new Map<string, CampaignRead>();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50).filter((id) => /^\d+$/.test(id));
    if (!chunk.length) continue;
    const r = await graph.request<Record<string, { id?: string; name?: string; effective_status?: string } | undefined>>("GET", "", { ids: chunk.join(","), fields: "name,effective_status" }, signal);
    for (const id of chunk) {
      const c = r[id];
      if (c) out.set(id, { id, name: c.name?.trim() || "Your campaign", effectiveStatus: c.effective_status ?? "UNKNOWN" });
    }
  }
  return out;
}

export interface MonthRow { campaignId: string; spendMinor: number; sales: number; salesValueMinor: number; leads: number }

/** This month's numbers per campaign (account time zone, as Meta counts a month). Only the ids asked for. */
export async function readMonthInsights(graph: GraphClient, adAccountId: string, campaignIds: string[], currency: string, signal?: AbortSignal): Promise<Map<string, MonthRow>> {
  const out = new Map<string, MonthRow>();
  const ids = campaignIds.filter((id) => /^\d+$/.test(id));
  if (!ids.length) return out;
  const r = await graph.request<{ data?: Array<Record<string, unknown>> }>("GET", `${actId(adAccountId)}/insights`, {
    level: "campaign",
    date_preset: "this_month",
    filtering: [{ field: "campaign.id", operator: "IN", value: ids }],
    fields: "campaign_id,spend,actions,action_values",
    limit: "500",
  }, signal);
  for (const row of r.data ?? []) {
    const id = typeof row.campaign_id === "string" ? row.campaign_id : null;
    if (!id || !ids.includes(id)) continue;
    const spend = Number(row.spend);
    out.set(id, {
      campaignId: id,
      spendMinor: Number.isFinite(spend) && spend > 0 ? toMinorUnits(spend, currency) : 0,
      sales: purchaseResults(row.actions),
      salesValueMinor: toMinorUnits(purchaseValue(row.action_values), currency),
      leads: leadResults(row.actions),
    });
  }
  return out;
}

export async function readAccountCurrency(graph: GraphClient, adAccountId: string, signal?: AbortSignal): Promise<string> {
  const r = await graph.request<{ currency?: string }>("GET", actId(adAccountId), { fields: "currency" }, signal);
  return typeof r.currency === "string" && /^[A-Z]{3}$/.test(r.currency) ? r.currency : "USD";
}

export interface RunningSnapshot {
  currency: string;
  statuses: Map<string, CampaignRead>;
  /** Month-to-date per campaign (a campaign with no delivery yet has no row). */
  month: Map<string, MonthRow>;
  /** Month-to-date spend over every campaign asked for. */
  spentMinor: number;
}

/** Everything the page and the cron need in one read: statuses, this month's numbers and the account currency. Throws if any part fails. */
export async function readRunningSnapshot(graph: GraphClient, campaigns: Array<{ campaignId: string; adAccountId: string | null }>, signal?: AbortSignal): Promise<RunningSnapshot> {
  const byAccount = new Map<string, string[]>();
  for (const c of campaigns) {
    if (!c.adAccountId) throw new Error("A campaign has no ad account on record.");
    byAccount.set(c.adAccountId, [...(byAccount.get(c.adAccountId) ?? []), c.campaignId]);
  }
  const snap: RunningSnapshot = { currency: "USD", statuses: new Map(), month: new Map(), spentMinor: 0 };
  let currency: string | null = null;
  for (const [account, ids] of byAccount) {
    for (const [id, s] of await readCampaignStatuses(graph, ids, signal)) snap.statuses.set(id, s);
    const cur = await readAccountCurrency(graph, account, signal);
    if (currency && currency !== cur) throw new Error(`Ad accounts use different currencies (${currency}, ${cur}).`);
    currency = cur;
    for (const [id, row] of await readMonthInsights(graph, account, ids, cur, signal)) {
      snap.month.set(id, row);
      snap.spentMinor += row.spendMinor;
    }
  }
  snap.currency = currency ?? "USD";
  return snap;
}

export interface AdRead { id: string; campaignId: string; effectiveStatus: string; createdTime: string | null }

/** Effective status and campaign of individual ads (one call for up to 50 ids). An ad Meta no longer knows is simply absent. */
export async function readAdStatuses(graph: GraphClient, ids: string[], signal?: AbortSignal): Promise<Map<string, AdRead>> {
  const out = new Map<string, AdRead>();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50).filter((id) => /^\d+$/.test(id));
    if (!chunk.length) continue;
    const r = await graph.request<Record<string, { id?: string; campaign_id?: string; effective_status?: string; created_time?: string } | undefined>>("GET", "", { ids: chunk.join(","), fields: "campaign_id,effective_status,created_time" }, signal);
    for (const id of chunk) {
      const a = r[id];
      if (a) out.set(id, { id, campaignId: a.campaign_id ?? "", effectiveStatus: a.effective_status ?? "UNKNOWN", createdTime: a.created_time ?? null });
    }
  }
  return out;
}

export interface AdWindowRow { metaAdId: string; spendMinor: number; sales: number; leads: number }

/** The last 7 days (the ad account's time zone) per ad, for the ads asked for. An ad with no delivery has no row. */
export async function readAdWindowInsights(graph: GraphClient, adAccountId: string, adIds: string[], currency: string, signal?: AbortSignal): Promise<Map<string, AdWindowRow>> {
  const out = new Map<string, AdWindowRow>();
  for (let i = 0; i < adIds.length; i += 50) {
    const ids = adIds.slice(i, i + 50).filter((id) => /^\d+$/.test(id));
    if (!ids.length) continue;
    const r = await graph.request<{ data?: Array<Record<string, unknown>> }>("GET", `${actId(adAccountId)}/insights`, {
      level: "ad", date_preset: "last_7d", filtering: [{ field: "ad.id", operator: "IN", value: ids }], fields: "ad_id,spend,actions", limit: "500",
    }, signal);
    for (const row of r.data ?? []) {
      const id = typeof row.ad_id === "string" ? row.ad_id : null;
      if (!id || !ids.includes(id)) continue;
      const spend = Number(row.spend);
      out.set(id, { metaAdId: id, spendMinor: Number.isFinite(spend) && spend > 0 ? toMinorUnits(spend, currency) : 0, sales: purchaseResults(row.actions), leads: leadResults(row.actions) });
    }
  }
  return out;
}

export interface RangeRead { spentMinor: number; visits: number; orders: number; salesMinor: number }

/** Account-level numbers for just the campaigns asked for, over one Meta date preset: spend, link clicks (visits), purchases and their value. */
export async function readRangeInsights(graph: GraphClient, adAccountId: string, campaignIds: string[], currency: string, datePreset: string, signal?: AbortSignal): Promise<RangeRead> {
  const total: RangeRead = { spentMinor: 0, visits: 0, orders: 0, salesMinor: 0 };
  const ids = campaignIds.filter((id) => /^\d+$/.test(id));
  if (!ids.length) return total;
  const r = await graph.request<{ data?: Array<Record<string, unknown>> }>("GET", `${actId(adAccountId)}/insights`, {
    level: "campaign", date_preset: datePreset, filtering: [{ field: "campaign.id", operator: "IN", value: ids }], fields: "campaign_id,spend,inline_link_clicks,actions,action_values", limit: "500",
  }, signal);
  for (const row of r.data ?? []) {
    const spend = Number(row.spend);
    const clicks = Number(row.inline_link_clicks);
    total.spentMinor += Number.isFinite(spend) && spend > 0 ? toMinorUnits(spend, currency) : 0;
    total.visits += Number.isFinite(clicks) && clicks > 0 ? Math.round(clicks) : 0;
    total.orders += purchaseResults(row.actions);
    total.salesMinor += toMinorUnits(purchaseValue(row.action_values), currency);
  }
  return total;
}
