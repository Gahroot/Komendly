// What Google says about campaigns Komendly created, right now: on/off, the budget really set there, and today's spend.
// Read only. A failed spend read is unknown (null), never zero.
import type { GoogleAdsClient } from "./client";
import type { Serving } from "./types";
import { mapServing } from "./sync";

export interface GoogleLive {
  serving: Serving;
  name: string;
  /** Average daily budget in minor units; null when it isn't a plain daily budget. */
  dailyBudgetMinor: number | null;
  /** The budget is shared with other campaigns, so changing or trusting it for one campaign isn't safe. */
  sharedBudget: boolean;
  /** Today in the account's time zone; null = Google didn't say. */
  spentTodayMinor: number | null;
}

interface Row { campaign?: { resourceName?: string; name?: string; status?: string }; campaignBudget?: { amountMicros?: string; explicitlyShared?: boolean; period?: string }; metrics?: { costMicros?: string } }
const minor = (micros: string | undefined) => (micros !== undefined && Number.isFinite(Number(micros)) ? Math.round(Number(micros) / 10_000) : null);

export async function readGoogleLive(client: GoogleAdsClient, customerId: string, campaignResources: readonly string[], signal?: AbortSignal): Promise<Map<string, GoogleLive>> {
  const out = new Map<string, GoogleLive>();
  const safe = campaignResources.filter((r) => /^customers\/\d+\/campaigns\/\d+$/.test(r));
  if (!safe.length) return out;
  const where = `campaign.resource_name IN (${safe.map((r) => `'${r}'`).join(",")})`;
  const [camps, today] = await Promise.all([
    client.search<Row>(customerId, `SELECT campaign.resource_name, campaign.name, campaign.status, campaign_budget.amount_micros, campaign_budget.explicitly_shared, campaign_budget.period FROM campaign WHERE ${where}`, signal),
    client.search<Row>(customerId, `SELECT campaign.resource_name, metrics.cost_micros FROM campaign WHERE ${where} AND segments.date DURING TODAY`, signal).catch(() => null),
  ]);
  const spentByRn = today === null ? null : new Map<string, string | undefined>();
  if (today !== null && spentByRn) {
    for (const t of today) {
      const rn = t.campaign?.resourceName;
      if (rn && !spentByRn.has(rn)) spentByRn.set(rn, t.metrics?.costMicros);
    }
  }
  for (const c of camps) {
    const rn = c.campaign?.resourceName;
    if (!rn) continue;
    // Google leaves campaigns with no activity out of a dated report, so "no row" in a good answer is a measured zero.
    const spent = spentByRn === null ? null : minor(spentByRn.get(rn) ?? "0");
    const daily = !c.campaignBudget?.period || c.campaignBudget.period === "DAILY";
    out.set(rn, {
      serving: mapServing(c.campaign?.status), name: c.campaign?.name ?? "", sharedBudget: c.campaignBudget?.explicitlyShared === true,
      dailyBudgetMinor: daily ? minor(c.campaignBudget?.amountMicros) : null, spentTodayMinor: spent,
    });
  }
  return out;
}
