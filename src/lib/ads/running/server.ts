// "Running ads": what the owner's published campaigns are doing, and the three things they can do about it: pause, turn back on,
// set a monthly limit. Reads Meta live (ads_management); nothing here is estimated. Web only.
import type { AdsWorkspace } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { metaAccess, metaActivateEnabled, requireMetaAccess } from "@/lib/ads/meta/access";
import { activationTargets } from "@/lib/ads/meta/core/activate";
import { activateViaGraph } from "@/lib/ads/meta/core/graph-publisher";
import { adsManagerUrl, placementGroupForRatio } from "@/lib/ads/meta/core/mapping";
import { DEFAULT_DAILY_BUDGET_MINOR } from "@/lib/ads/meta/core/publish";
import { RATIOS } from "@/lib/ads/contracts";
import { isMetaAuthError, setStatus } from "@/lib/ads/meta/core/team-graph";
import { fromMinorUnits } from "@/lib/ads/meta/publish-options";
import { AdsHttpError } from "@/lib/ads/workspace";
import type { CampaignState, RunningCampaign, RunningView } from "./contracts";
import { approvedPausedAdIds, defaultEnforceDeps, graphFor, loadLastActions, loadLimit, loadOurCampaigns, recordAction, teamManagedCampaignIds } from "./db";
import { enforceWorkspaceLimit } from "./enforce";
import { LIMIT_EVENT, daysLeftInMonth, defaultLimitMinor, limitStatus, moneyMinor, monthKey, suggestedMonthlyLimitMajor, validateLimitMajor } from "./limit";
import { readAccountCurrency, readRunningSnapshot, type RunningSnapshot } from "./meta-read";
import { campaignState, headlineFor } from "./state";

export interface RunningAccess { userId: string; workspace: AdsWorkspace; role: string }

const monthLabel = (now: Date) => now.toLocaleString("en-US", { month: "long", timeZone: "UTC" });
export const needsReconnect = (e: unknown) => (e instanceof AdsHttpError && (e.code === "meta_expired" || e.code === "meta_not_connected")) || isMetaAuthError(e);

export async function loadRunningView(ws: AdsWorkspace, now: Date = new Date()): Promise<RunningView & { headline?: string }> {
  const access = await metaAccess(ws);
  if (access === "disabled") throw new AdsHttpError(404, "not_found", "Not found.");
  if (access === "upgrade") return { access: "upgrade" };

  const [conn, ours, limit, canResume, managed, mandate] = await Promise.all([
    prisma.metaConnection.findUnique({ where: { workspaceId: ws.id }, select: { id: true } }),
    loadOurCampaigns(ws.id),
    loadLimit(ws.id),
    metaActivateEnabled(ws),
    teamManagedCampaignIds(ws.id),
    prisma.marketingMandate.findUnique({ where: { workspaceId: ws.id }, select: { campaignId: true, monthlyLimitMinor: true, currency: true } }),
  ]);
  const last = await loadLastActions(ws.id, ours.map((c) => c.campaignId));

  let snap: RunningSnapshot | null = null;
  let reconnect = !conn && ours.length > 0;
  let readError: string | null = null;
  if (conn && ours.length) {
    try {
      snap = await readRunningSnapshot(await graphFor(ws.id), ours);
    } catch (e) {
      if (needsReconnect(e)) { reconnect = true; readError = "Your Facebook connection needs to be renewed."; }
      else readError = "We couldn't reach Facebook just now.";
    }
  }

  const currency = snap?.currency ?? limit?.currency ?? mandate?.currency ?? "USD";
  const campaigns: RunningCampaign[] = ours.map((c) => {
    const s = snap?.statuses.get(c.campaignId);
    const m = snap?.month.get(c.campaignId);
    const stopped = last.get(c.campaignId)?.kind === "capped";
    const state: CampaignState = !snap ? "unknown" : s ? campaignState(s.effectiveStatus, stopped) : "ended";
    return {
      campaignId: c.campaignId, name: s?.name ?? "Your campaign", state, ads: c.rows.length, adSets: c.adSets, dailyBudgetMinor: c.budgetMinor,
      spentMinor: snap ? (m?.spendMinor ?? 0) : null, sales: m?.sales ?? 0, salesValueMinor: m?.salesValueMinor ?? 0, leads: m?.leads ?? 0,
      adsManagerUrl: c.adAccountId ? adsManagerUrl(c.adAccountId, c.campaignId) : null, headline: c.headline,
      ...(managed.has(c.campaignId) ? { teamManaged: true } : {}),
    };
  });
  const totals = campaigns.reduce((t, c) => ({ spentMinor: t.spentMinor + (c.spentMinor ?? 0), sales: t.sales + c.sales, salesValueMinor: t.salesValueMinor + c.salesValueMinor, leads: t.leads + c.leads }), { spentMinor: 0, sales: 0, salesValueMinor: 0, leads: 0 });
  const status = limit && snap ? limitStatus(limit.monthlyLimitMinor, snap.spentMinor) : null;
  const newest = ours[0];
  const hasTeamCampaign = campaigns.some((c) => c.teamManaged);
  return {
    access: "ok", connected: !!conn, reconnect, currency, monthLabel: monthLabel(now), daysLeft: daysLeftInMonth(now),
    limit: limit ? { monthlyLimitMinor: limit.monthlyLimitMinor, restartNextMonth: limit.restartNextMonth, spentMinor: snap ? snap.spentMinor : null, pct: status?.pct ?? 0, remainingMinor: status?.remainingMinor ?? limit.monthlyLimitMinor, level: status?.level ?? "ok" } : null,
    ...(hasTeamCampaign && mandate ? { teamLimit: { monthlyLimitMinor: mandate.monthlyLimitMinor, currency: mandate.currency } } : {}),
    suggestedLimitMajor: newest ? suggestedMonthlyLimitMajor(fromMinorUnits(newest.budgetMinor ?? 500, currency), newest.adSets || 1) : 150,
    totals, campaigns, readError, canResume,
    headline: headlineFor({ campaigns, totals, currency, monthLabel: monthLabel(now), readError: !!readError }),
  };
}

/** Pause one campaign, or all of the owner's campaigns. Pausing is always allowed and needs no limit or flag. */
export async function pauseCampaigns(a: RunningAccess, which: string[] | "all"): Promise<{ paused: string[]; failed: string[] }> {
  await requireMetaAccess(a.workspace);
  const ours = await loadOurCampaigns(a.workspace.id);
  const ids = which === "all" ? ours.map((c) => c.campaignId) : which;
  if (!ids.length || ids.some((id) => !ours.some((c) => c.campaignId === id))) throw new AdsHttpError(404, "not_found", "We didn't create that campaign.");
  const graph = await graphFor(a.workspace.id).catch((e) => { throw needsReconnect(e) ? new AdsHttpError(409, "meta_expired", "Your Facebook connection needs to be renewed. Reconnect, then try again.") : e; });
  const mandate = await prisma.marketingMandate.findUnique({ where: { workspaceId: a.workspace.id }, select: { id: true, campaignId: true, status: true } });
  let names = new Map<string, string>();
  try { names = new Map([...(await readRunningSnapshot(graph, ours.filter((c) => ids.includes(c.campaignId)))).statuses].map(([id, s]) => [id, s.name])); } catch { /* names are a nicety */ }
  const out = { paused: [] as string[], failed: [] as string[] };
  for (const id of ids) {
    try {
      await setStatus(graph, id, "PAUSED");
      out.paused.push(id);
      if (mandate && mandate.campaignId === id && mandate.status === "active") {
        await prisma.marketingMandate.update({ where: { id: mandate.id }, data: { status: "paused", state: "paused", stateReason: "You paused your ads." } });
      }
      await recordAction(a.workspace.id, { kind: "owner_paused", campaignId: id, summary: `You paused “${names.get(id) ?? "your campaign"}”.`, evidence: { via: "running_page", by: a.userId } });
    } catch (e) {
      if (needsReconnect(e)) throw new AdsHttpError(409, "meta_expired", "Your Facebook connection needs to be renewed. Reconnect, then try again.");
      out.failed.push(id);
    }
  }
  return out;
}

/**
 * Everything that must be true before Komendly may spend money again for this owner: owner role, the meta_activate flag, a monthly
 * limit with room left, and a readable Meta account. Returns what the caller needs to turn things on. Throws plain-words errors.
 */
export async function prepareToSpend(a: RunningAccess, now: Date = new Date()) {
  if (a.role !== "owner") throw new AdsHttpError(403, "owner_only", "Only the account owner can turn ads back on.");
  await requireMetaAccess(a.workspace);
  if (!(await metaActivateEnabled(a.workspace))) throw new AdsHttpError(404, "not_found", "Not found.");
  const ours = await loadOurCampaigns(a.workspace.id);
  const limit = await loadLimit(a.workspace.id);
  return { ours, limit, check: async () => {
    if (!limit) throw new AdsHttpError(409, "no_limit", "Set your monthly limit first, then turn your ads back on.");
    let snap: RunningSnapshot;
    let graph;
    try {
      graph = await graphFor(a.workspace.id);
      snap = await readRunningSnapshot(graph, ours);
    } catch (e) {
      if (needsReconnect(e)) throw new AdsHttpError(409, "meta_expired", "Your Facebook connection needs to be renewed. Reconnect, then try again.");
      throw new AdsHttpError(502, "meta_unreachable", "We couldn't check your spend with Facebook. Try again in a minute.");
    }
    if (snap.currency !== limit.currency) throw new AdsHttpError(409, "currency_mismatch", "Your ad account's currency changed. Set your monthly limit again.");
    if (snap.spentMinor >= limit.monthlyLimitMinor) {
      throw new AdsHttpError(409, "limit_reached", `You've reached your ${moneyMinor(limit.monthlyLimitMinor, limit.currency)} limit for ${monthLabel(now)}. Raise the limit to turn your ads back on.`);
    }
    return { graph, snap };
  } };
}

/** Turn a paused campaign back on: needs a monthly limit, room under it, and the meta_activate flag (this spends money again). */
export async function resumeCampaign(a: RunningAccess, campaignId: string, now: Date = new Date()): Promise<void> {
  if ((await teamManagedCampaignIds(a.workspace.id)).has(campaignId)) {
    throw new AdsHttpError(409, "team_managed", "Turn this campaign back on from Marketing team so your spend authorization stays updated.");
  }
  const prep = await prepareToSpend(a, now);
  const camp = prep.ours.find((c) => c.campaignId === campaignId);
  const targets = camp ? activationTargets(camp.rows, campaignId) : null;
  if (!camp || !targets) throw new AdsHttpError(404, "not_found", "We didn't create that campaign.");
  const keepPaused = await approvedPausedAdIds(a.workspace.id);
  const adIds = targets.adIds.filter((id) => !keepPaused.has(id));
  if (!adIds.length) throw new AdsHttpError(409, "all_paused_by_you", "Every ad in this campaign is one you paused yourself. Turn one back on from Needs your OK first.");
  const { graph, snap } = await prep.check();
  try {
    await activateViaGraph(graph, [...adIds, ...targets.adSetIds, targets.campaignId]);
  } catch (e) {
    if (needsReconnect(e)) throw new AdsHttpError(409, "meta_expired", "Your Facebook connection needs to be renewed. Reconnect, then try again.");
    throw new AdsHttpError(502, "meta_unreachable", "Facebook didn't turn the ads on. Try again in a minute.");
  }
  await recordAction(a.workspace.id, { kind: "owner_resumed", campaignId, summary: `You turned “${snap.statuses.get(campaignId)?.name ?? "your campaign"}” back on.`, evidence: { via: "running_page", by: a.userId, month: monthKey(now) } });
}

/** Records the owner's monthly limit (newest event wins), then enforces it right away so a lowered limit stops ads now. */
export async function saveLimit(a: RunningAccess, input: { major: unknown; restartNextMonth: boolean; currency?: string }): Promise<{ monthlyLimitMinor: number }> {
  if (a.role !== "owner") throw new AdsHttpError(403, "owner_only", "Only the account owner can change the monthly limit.");
  await requireMetaAccess(a.workspace);
  const currency = input.currency && /^[A-Z]{3}$/.test(input.currency) ? input.currency : (await loadLimit(a.workspace.id))?.currency ?? "USD";
  const v = validateLimitMajor(input.major, currency);
  if (!v.ok) throw new AdsHttpError(400, "invalid", v.error);
  await recordLimit(a.workspace.id, { monthlyLimitMinor: v.minor, currency, restartNextMonth: input.restartNextMonth, userId: a.userId, source: "running_page" });
  await enforceWorkspaceLimit(a.workspace.id, defaultEnforceDeps).catch((e) => console.error("[running] enforce after limit change failed", e));
  return { monthlyLimitMinor: v.minor };
}

/** Writes the limit event + its feed line. Also used by the publish route so every published campaign has a limit. */
export async function recordLimit(workspaceId: string, l: { monthlyLimitMinor: number; currency: string; restartNextMonth: boolean; userId: string; source: string }): Promise<void> {
  await prisma.adsEvent.create({
    data: { name: LIMIT_EVENT, workspaceId, userId: l.userId, props: { monthlyLimitMinor: l.monthlyLimitMinor, currency: l.currency, restartNextMonth: l.restartNextMonth, source: l.source } },
  });
  await recordAction(workspaceId, { kind: "limit_changed", summary: `You set your monthly limit to ${moneyMinor(l.monthlyLimitMinor, l.currency)}.`, evidence: { monthlyLimitMinor: l.monthlyLimitMinor, source: l.source } });
}

/**
 * Called by the publish route before anything is created: the owner's typed limit is recorded (newest wins); with none typed
 * (API/CLI callers) a limit is only recorded when the workspace has none yet: the daily budgets over a month. The currency is the
 * ad account's own, read from Meta, because the cron compares spend in that currency.
 */
export async function ensureLimitForPublish(a: { workspaceId: string; userId: string }, req: { adAccountId: string; budget?: number; ratios?: readonly string[]; monthlyLimit?: number }): Promise<void> {
  const existing = await loadLimit(a.workspaceId);
  if (!req.monthlyLimit && existing) return;
  let currency = existing?.currency ?? "USD";
  try { currency = await readAccountCurrency(await graphFor(a.workspaceId), req.adAccountId); } catch { /* keep the known currency */ }
  const groups = new Set((req.ratios ?? RATIOS).map((r) => placementGroupForRatio(r as (typeof RATIOS)[number]))).size || 1;
  const minor = req.monthlyLimit ?? defaultLimitMinor(req.budget ?? DEFAULT_DAILY_BUDGET_MINOR, groups, currency);
  const v = validateLimitMajor(fromMinorUnits(minor, currency), currency);
  if (!v.ok) throw new AdsHttpError(400, "invalid", v.error);
  await recordLimit(a.workspaceId, { monthlyLimitMinor: v.minor, currency, restartNextMonth: existing?.restartNextMonth ?? true, userId: a.userId, source: "publish" });
}
