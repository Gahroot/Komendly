// The monthly spend limit, enforced: read this month's spend for the campaigns Komendly published for an owner, stop them at the
// limit, restart the ones that only stopped because of it. Framework-free; the cron and "set my limit" call it with real deps.
// Never acts on missing data: if Meta can't be read, nothing is paused or restarted.
import { activationTargets } from "@/lib/ads/meta/core/activate";
import { activateViaGraph, type GraphClient } from "@/lib/ads/meta/core/graph-publisher";
import { isMetaAuthError, setStatus } from "@/lib/ads/meta/core/team-graph";
import { monthKey, moneyMinor, type MonthlyLimit } from "./limit";
import { readRunningSnapshot, type CampaignRead } from "./meta-read";
import { decideLimitActions, type CronCampaign } from "./state";

export interface OurCampaign {
  campaignId: string;
  adAccountId: string | null;
  /** Published rows, so a restart turns on exactly the ads and ad sets Komendly made. */
  rows: Array<{ campaignId: string | null; adSetId: string | null; metaAdId: string | null; status: string }>;
  jobId: string | null;
  headline: string | null;
  adSets: number;
}

export type ActionRecord =
  | { kind: "capped"; summary: string; campaignId: string; evidence: { month: string; spentMinor: number; limitMinor: number }; outcome: "done" | "failed"; dedupeKey?: string }
  | { kind: "uncapped"; summary: string; campaignId: string; evidence: { month: string; spentMinor: number; limitMinor: number }; outcome: "done" | "failed"; dedupeKey?: string }
  | { kind: "needs_reconnect"; summary: string; dedupeKey: string };

export interface EnforceDeps {
  killed(): Promise<boolean>;
  limit(workspaceId: string): Promise<MonthlyLimit | null>;
  campaigns(workspaceId: string): Promise<OurCampaign[]>;
  last(workspaceId: string, campaignIds: string[]): Promise<Map<string, CronCampaign["last"]>>;
  /** Ads the owner paused on purpose (OK on a "Needs your OK" ask). A restart leaves them paused. Optional: none when absent. */
  pausedAds?(workspaceId: string): Promise<Set<string>>;
  /** A Graph client for the owner's connection; throws when not connected or expired. */
  graph(workspaceId: string): Promise<GraphClient>;
  record(workspaceId: string, a: ActionRecord): Promise<void>;
}

export interface EnforceResult { workspaceId: string; skipped?: "killed" | "no_limit" | "no_campaigns" | "needs_reconnect" | "read_failed"; monthSpentMinor?: number; paused: string[]; resumed: string[]; failed: string[] }

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

export async function enforceWorkspaceLimit(workspaceId: string, deps: EnforceDeps, now: Date = new Date()): Promise<EnforceResult> {
  const res: EnforceResult = { workspaceId, paused: [], resumed: [], failed: [] };
  if (await deps.killed()) return { ...res, skipped: "killed" };
  const limit = await deps.limit(workspaceId);
  if (!limit) return { ...res, skipped: "no_limit" };
  const ours = await deps.campaigns(workspaceId);
  if (!ours.length) return { ...res, skipped: "no_campaigns" };

  let graph: GraphClient;
  try {
    graph = await deps.graph(workspaceId);
  } catch {
    await deps.record(workspaceId, { kind: "needs_reconnect", summary: "Your Facebook connection needs to be renewed so we can keep your spend limit.", dedupeKey: `reconnect:${workspaceId}:${now.toISOString().slice(0, 10)}` });
    return { ...res, skipped: "needs_reconnect" };
  }

  const month = monthKey(now);
  let statuses: Map<string, CampaignRead>;
  let spent: number;
  try {
    const snap = await readRunningSnapshot(graph, ours);
    if (snap.currency !== limit.currency) throw new Error(`Ad account currency ${snap.currency} differs from the limit currency ${limit.currency}.`);
    statuses = snap.statuses;
    spent = snap.spentMinor;
  } catch (e) {
    if (isMetaAuthError(e)) {
      await deps.record(workspaceId, { kind: "needs_reconnect", summary: "Your Facebook connection needs to be renewed so we can keep your spend limit.", dedupeKey: `reconnect:${workspaceId}:${now.toISOString().slice(0, 10)}` });
      return { ...res, skipped: "needs_reconnect" };
    }
    return { ...res, skipped: "read_failed" };
  }
  res.monthSpentMinor = spent;

  const last = await deps.last(workspaceId, ours.map((c) => c.campaignId));
  const cronCampaigns: CronCampaign[] = ours.flatMap((c) => {
    const s = statuses.get(c.campaignId);
    return s ? [{ campaignId: c.campaignId, effectiveStatus: s.effectiveStatus, last: last.get(c.campaignId) ?? null }] : [];
  });
  const actions = decideLimitActions({ limit, monthSpentMinor: spent, month, campaigns: cronCampaigns });
  const evidence = { month, spentMinor: spent, limitMinor: limit.monthlyLimitMinor };

  for (const a of actions) {
    const camp = ours.find((c) => c.campaignId === a.campaignId)!;
    const name = statuses.get(a.campaignId)?.name ?? "your campaign";
    try {
      if (a.type === "pause") {
        await setStatus(graph, a.campaignId, "PAUSED");
        res.paused.push(a.campaignId);
        await deps.record(workspaceId, { kind: "capped", campaignId: a.campaignId, evidence, outcome: "done", summary: `Stopped “${name}”: you reached your ${moneyMinor(limit.monthlyLimitMinor, limit.currency)} limit for this month.` });
      } else {
        const t = activationTargets(camp.rows, a.campaignId);
        if (!t) throw new Error("Nothing Komendly published in this campaign.");
        const keepPaused = (await deps.pausedAds?.(workspaceId)) ?? new Set<string>();
        const adIds = t.adIds.filter((id) => !keepPaused.has(id));
        if (!adIds.length) throw new Error("Every ad here is one you paused yourself.");
        await activateViaGraph(graph, [...adIds, ...t.adSetIds, t.campaignId]);
        res.resumed.push(a.campaignId);
        await deps.record(workspaceId, { kind: "uncapped", campaignId: a.campaignId, evidence, outcome: "done", summary: `Turned “${name}” back on: there is room under your ${moneyMinor(limit.monthlyLimitMinor, limit.currency)} monthly limit.` });
      }
    } catch (e) {
      if (isMetaAuthError(e)) {
        await deps.record(workspaceId, { kind: "needs_reconnect", summary: "Your Facebook connection needs to be renewed so we can keep your spend limit.", dedupeKey: `reconnect:${workspaceId}:${now.toISOString().slice(0, 10)}` });
        return { ...res, skipped: "needs_reconnect" };
      }
      res.failed.push(a.campaignId);
      // One failure line per campaign per hour, not one every five minutes.
      await deps.record(workspaceId, { kind: a.type === "pause" ? "capped" : "uncapped", campaignId: a.campaignId, evidence, outcome: "failed", dedupeKey: `fail:${a.type}:${a.campaignId}:${now.toISOString().slice(0, 13)}`,
        summary: a.type === "pause" ? `We could not stop “${name}” at your limit (${errText(e)}). Pause it in Ads Manager.` : `We could not turn “${name}” back on (${errText(e)}).` });
    }
  }
  return res;
}
