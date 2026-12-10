// Web side of the sales view: what Facebook counted for the campaigns Komendly runs, over one date range. Reads live; nothing is stored.
import type { AdsWorkspace } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { metaAccess } from "@/lib/ads/meta/access";
import { AdsHttpError } from "@/lib/ads/workspace";
import { graphFor, loadOurCampaigns } from "./db";
import { readAccountCurrency, readRangeInsights } from "./meta-read";
import { SALES_PRESET, type SalesNumbers, type SalesRange } from "./sales";
import { needsReconnect } from "./server";

export type SalesView =
  | { access: "upgrade" }
  | { access: "ok"; range: SalesRange; currency: string; hasAds: boolean; reconnect: boolean; readError: string | null; numbers: SalesNumbers | null; asOf: string };

export async function loadSales(ws: AdsWorkspace, range: SalesRange, now: Date = new Date()): Promise<SalesView> {
  const access = await metaAccess(ws);
  if (access === "disabled") throw new AdsHttpError(404, "not_found", "Not found.");
  if (access === "upgrade") return { access: "upgrade" };
  const [ours, conn] = await Promise.all([loadOurCampaigns(ws.id), prisma.metaConnection.findUnique({ where: { workspaceId: ws.id }, select: { id: true } })]);
  const base = { access: "ok" as const, range, currency: "USD", hasAds: ours.length > 0, reconnect: !conn && ours.length > 0, readError: null as string | null, numbers: null as SalesNumbers | null, asOf: now.toISOString() };
  if (!ours.length || !conn) return base;
  try {
    const graph = await graphFor(ws.id);
    const byAccount = new Map<string, string[]>();
    for (const c of ours) if (c.adAccountId) byAccount.set(c.adAccountId, [...(byAccount.get(c.adAccountId) ?? []), c.campaignId]);
    const accounts = [...byAccount];
    if (accounts.length !== 1) return { ...base, readError: "Your ads are in more than one ad account, so we can't add them up yet." };
    const [account, ids] = accounts[0]!;
    const currency = await readAccountCurrency(graph, account);
    const r = await readRangeInsights(graph, account, ids, currency, SALES_PRESET[range]);
    return { ...base, currency, numbers: r, asOf: new Date().toISOString() };
  } catch (e) {
    return needsReconnect(e) ? { ...base, reconnect: true, readError: "Your Facebook connection needs to be renewed." } : { ...base, readError: "We couldn't reach Facebook just now." };
  }
}
