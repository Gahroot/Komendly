// Ozzy's team operating EXISTING Meta campaigns the owner explicitly delegated (MarketingDelegation rows; consent flow:
// src/lib/ads/team/delegation-server.ts). Called from team-ops.ts. The hard rules, each covered by engine/test/team-delegation.test.ts:
//  - ONLY campaigns with an active delegation row are touched, and every write goes through a Fence that lists the delegated
//    campaign's own ad sets/ads: any other id throws before a request is made.
//  - Never raises anything: lowers daily budgets to the owner's ceiling, pauses the campaign (monthly limit used up, ceiling
//    can't be verified), pauses clearly losing ads. Spend counts against the SAME monthly limit as the Komendly campaign.
//  - Owner-paused campaigns are left alone. We only resume what WE paused, and only when spend and ceiling are verified.
//  - Revoke = pause first (unless keepRunningOnCancel), then release. Cancel/stop honours keepRunningOnCancel (default pause).
//  - Spend that Meta didn't report is "unknown", never 0: nothing is resumed and no budget is touched except lowering.
import {
  fetchAccountInsights, fetchDailyAdInsights, isMetaAuthError, listAdSets, listAds, readCampaignInfo, setCampaignDailyBudget, setDailyBudget, setStatus,
  type GraphClient, type TeamAccount,
} from "../../../src/lib/ads/meta/core/team-graph";
import { MetaApiError } from "../../../src/lib/ads/meta/core/types";
import { budgetGuard, currencyProblem, dayKey, decideOptimizations, formatMoney, type AdStats } from "../../../src/lib/ads/team/contracts";
import {
  DELEGATION_REASONS, delegationStopPlan, effectiveCeilingMinor, planBudgetCeiling, spendSince, stripAct, type DelegationState,
} from "../../../src/lib/ads/team/delegation";
import { errMsg } from "../log";
import { captainDailyBudgetMinor, dailyMaxReachedReason, managementAllowed, type CaptainMaxima } from "../../../src/lib/ads/team/captain-max";
import type { ActionInput, TeamMandate } from "./team-ops";

export interface TeamDelegation {
  id: string; workspaceId: string; adAccountId: string; metaCampaignId: string; campaignName: string | null;
  status: string; state: string; stateReason: string | null; consentedAt: Date; dailyBudgetCeilingMinor: number; keepRunningOnCancel: boolean;
  revokedAt: Date | null; lastAnalyzedOn: string | null; lastSpendMinor: number | null; lastSpendMonth: string | null;
}
export type DelegationPatch = Partial<Pick<TeamDelegation, "status" | "state" | "stateReason" | "revokedAt" | "lastAnalyzedOn" | "lastSpendMinor" | "lastSpendMonth" | "campaignName">> & { lastCheckedAt?: Date; revokedByUserId?: string | null };

export interface DelegationStore {
  /** The owner asked Captain to pause this delegated campaign (MarketingAction delegation_pause_requested, delegatedStopKey). */
  stopRequested?(del: TeamDelegation): Promise<boolean>;
  /** Delegations in status active or revoking for the workspace. */
  delegations(workspaceId: string): Promise<TeamDelegation[]>;
  updateDelegation(id: string, patch: DelegationPatch): Promise<void>;
  /** Newest team action of this kind for one Meta object (the daily-maximum resume waits for the next account day). */
  lastActionAt?(workspaceId: string, kind: ActionInput["kind"], metaObjectId?: string): Promise<Date | null>;
}

/** Ad Department (self-managing) campaigns are operated only under an owner-approved Captain daily maximum. */
export const CAPTAIN_MAX_REQUIRED_REASON = "Ozzy only looks after this campaign once you approve a hard daily maximum for it in chat. Until then it runs exactly as you set it in Ads Manager.";

export interface DelegationEnv {
  m: TeamMandate;
  now: Date;
  signal?: AbortSignal;
  graph: GraphClient;
  store: DelegationStore;
  act(a: Omit<ActionInput, "workspaceId">): Promise<void>;
  tickKey: string;
  /** Captain hard daily maximums (per delegated campaign). Missing = none. */
  captain?: CaptainMaxima;
  /** Owner notice (same email as the team's own pauses). */
  notify?(reason: string): Promise<void>;
}

/** Every write of this module goes through here: only ids of the delegated campaign itself. */
export class Fence {
  private ids = new Set<string>();
  constructor(readonly campaignId: string) { this.ids.add(campaignId); }
  add(...ids: Array<string | null | undefined>): void { for (const i of ids) if (i) this.ids.add(i); }
  allow(id: string): void {
    if (!this.ids.has(id)) throw new Error(`refused: ${id} is not part of delegated campaign ${this.campaignId}`);
  }
}

const isGone = (e: unknown) => e instanceof MetaApiError && (e.code === 100 || e.code === 803) && !isMetaAuthError(e);
const money = (m: TeamMandate, x: number) => formatMoney(x, m.currency);

async function setDState(env: DelegationEnv, del: TeamDelegation, state: DelegationState, reason: string | null, a?: { kind: ActionInput["kind"]; outcome?: ActionInput["outcome"]; summary: string; evidence?: Record<string, unknown> }): Promise<void> {
  const changed = del.state !== state || del.stateReason !== reason;
  if (!changed) return;
  del.state = state;
  del.stateReason = reason;
  await env.store.updateDelegation(del.id, { state, stateReason: reason });
  if (a) await env.act({ role: "launch", kind: a.kind, outcome: a.outcome, summary: a.summary, evidence: a.evidence, metaObjectId: del.metaCampaignId, dedupeKey: `${del.id}:${state}:${env.tickKey}` });
}

async function endDelegation(env: DelegationEnv, del: TeamDelegation, state: DelegationState, reason: string | null, summary: string, by?: string | null): Promise<void> {
  del.status = "revoked"; del.state = state; del.stateReason = reason; del.revokedAt = env.now;
  await env.store.updateDelegation(del.id, { status: "revoked", state, stateReason: reason, revokedAt: env.now, ...(by !== undefined ? { revokedByUserId: by } : {}) });
  await env.act({ role: "director", kind: "delegation_ended", summary, metaObjectId: del.metaCampaignId, dedupeKey: `${del.id}:ended:${del.revokedAt?.getTime()}`, evidence: { state, campaignId: del.metaCampaignId } });
}

// ---------- spend ----------

export interface DelegatedSpend {
  /** Best number per delegation (measured, or the last measured one when Meta's answer contradicts it).
   * todayMinor: today's measured spend (account time zone); null/missing = Meta has no row for today (unknown, not zero). */
  byId: Map<string, { spendMinor: number; known: boolean; todayMinor?: number | null }>;
  totalMinor: number;
}

/** Month-to-date spend since consent for each active delegation, from ONE account insights call (daily rows, account time zone). */
export async function readDelegatedSpend(env: DelegationEnv, account: TeamAccount, dels: TeamDelegation[]): Promise<DelegatedSpend> {
  const out: DelegatedSpend = { byId: new Map(), totalMinor: 0 };
  if (!dels.length) return out;
  const tz = account.timezone;
  const today = dayKey(env.now, tz);
  const month = today.slice(0, 7);
  const ins = await fetchAccountInsights(env.graph, env.m.adAccountId, { since: `${month}-01`, until: today, level: "campaign", daily: true, campaignIds: dels.map((d) => d.metaCampaignId), currency: account.currency }, env.signal);
  for (const del of dels) {
    const rows = ins.rows.filter((r) => r.id === del.metaCampaignId && r.day).map((r) => ({ day: r.day!, spendMinor: r.spendMinor }));
    const spend = spendSince(rows, dayKey(del.consentedAt, tz));
    const hadSpend = del.lastSpendMonth === month && (del.lastSpendMinor ?? 0) > 0;
    const known = rows.length > 0 || !hadSpend; // empty after measured spend this month is a contradiction, not a zero
    const spendMinor = known ? spend : Math.max(0, del.lastSpendMinor ?? 0);
    const todayRows = rows.filter((r) => r.day === today);
    out.byId.set(del.id, { spendMinor, known, todayMinor: todayRows.length ? todayRows.reduce((t, r) => t + r.spendMinor, 0) : null });
    out.totalMinor += spendMinor;
    if (known && (del.lastSpendMonth !== month || del.lastSpendMinor !== spend)) {
      del.lastSpendMinor = spend; del.lastSpendMonth = month;
      await env.store.updateDelegation(del.id, { lastSpendMinor: spend, lastSpendMonth: month });
    }
  }
  return out;
}

// ---------- operate ----------

export interface DelegationRunCtx {
  account: TeamAccount;
  spend: DelegatedSpend;
  /** Month-to-date of the Komendly campaign (null = unknown/not launched counts as 0 here, but flags `komendlyKnown` false). */
  komendlyMtdMinor: number;
  komendlyKnown: boolean;
}

/** Revocations first (pause-before-revoke), then every active delegation. Returns the non-auth errors (each already recorded). */
export async function runDelegations(env: DelegationEnv, dels: TeamDelegation[], account: TeamAccount | null, komendly: { mtdMinor: number; known: boolean }, spendIn?: DelegatedSpend): Promise<string[]> {
  const errors: string[] = [];
  for (const del of dels.filter((x) => x.status === "revoking")) {
    try { await finishRevoke(env, del); } catch (e) { if (isMetaAuthError(e)) throw e; errors.push(errMsg(e)); }
  }
  const live = dels.filter((x) => x.status === "active");
  if (!live.length) return errors;
  if (!account) return errors;
  const problem = currencyProblem(account.currency, env.m.currency);
  if (problem) {
    for (const del of live) await setDState(env, del, "blocked", problem, { kind: "blocked", outcome: "failed", summary: problem });
    return errors; // can't convert amounts safely: refuse, change nothing
  }
  let spend = spendIn;
  try {
    spend ??= await readDelegatedSpend(env, account, live);
  } catch (e) {
    if (isMetaAuthError(e)) throw e;
    errors.push(errMsg(e));
    await env.act({ role: "analyst", kind: "metrics_read", outcome: "failed", summary: "Couldn't read your delegated campaigns' spend from Meta just now. Nothing was raised and budgets stay as they are; I'll check again in 15 minutes.", evidence: { error: errMsg(e).slice(0, 200) }, dedupeKey: `${env.m.id}:deleg_spend_failed:${env.tickKey}` });
    spend = { byId: new Map(live.map((d) => [d.id, { spendMinor: Math.max(0, d.lastSpendMinor ?? 0), known: false }])), totalMinor: live.reduce((t, d) => t + Math.max(0, d.lastSpendMinor ?? 0), 0) };
  }
  const ctx: DelegationRunCtx = { account, spend, komendlyMtdMinor: komendly.mtdMinor, komendlyKnown: komendly.known };
  for (const del of live) {
    try {
      await operateOne(env, del, ctx);
    } catch (e) {
      if (isMetaAuthError(e)) throw e;
      errors.push(errMsg(e));
      await env.act({ role: "launch", kind: "blocked", outcome: "failed", metaObjectId: del.metaCampaignId, summary: `Couldn't check "${del.campaignName ?? del.metaCampaignId}" with Meta just now (${errMsg(e).slice(0, 100)}). Nothing was raised; I'll try again in 15 minutes.`, dedupeKey: `${del.id}:err:${env.tickKey}` });
    }
  }
  return errors;
}

/** Pause and read it back: a Captain stop request is only reported done once Meta confirms PAUSED. */
async function confirmedPause(env: DelegationEnv, id: string) {
  await setStatus(env.graph, id, "PAUSED", env.signal);
  const actual = await readCampaignInfo(env.graph, id, env.signal);
  if (actual.id !== id || actual.status !== "PAUSED") throw new Error("Meta has not confirmed the pause. This campaign may still spend.");
}

async function operateOne(env: DelegationEnv, del: TeamDelegation, ctx: DelegationRunCtx): Promise<void> {
  const { m, now, graph } = env;
  const label = del.campaignName ?? del.metaCampaignId;
  // Team plan: unchanged. Ad Department: only a campaign the owner put under a Captain hard daily maximum is operated.
  const max = env.captain?.campaigns.get(del.metaCampaignId) ?? null;
  if (!managementAllowed(m.workspace, !!max)) {
    await setDState(env, del, "blocked", CAPTAIN_MAX_REQUIRED_REASON, { kind: "blocked", outcome: "skipped", summary: `"${label}": ${CAPTAIN_MAX_REQUIRED_REASON}` });
    return;
  }
  if (stripAct(del.adAccountId) !== stripAct(m.adAccountId)) {
    await setDState(env, del, "blocked", DELEGATION_REASONS.accountChanged, { kind: "blocked", outcome: "skipped", summary: `"${label}": ${DELEGATION_REASONS.accountChanged}` });
    return;
  }
  const fence = new Fence(del.metaCampaignId);
  let info;
  try {
    info = await readCampaignInfo(graph, del.metaCampaignId, env.signal);
  } catch (e) {
    if (!isGone(e)) throw e;
    await endDelegation(env, del, "gone", DELEGATION_REASONS.gone, `"${label}" no longer exists in Meta, so I stopped looking after it.`);
    return;
  }
  if (!info.accountId || stripAct(info.accountId) !== stripAct(m.adAccountId)) { // unknown account = not provably the authorized one: fail closed
    await setDState(env, del, "blocked", DELEGATION_REASONS.accountChanged, { kind: "blocked", outcome: "skipped", summary: `"${label}": ${DELEGATION_REASONS.accountChanged}` });
    return;
  }
  if (info.status === "DELETED" || info.status === "ARCHIVED") {
    await endDelegation(env, del, "gone", DELEGATION_REASONS.gone, `"${label}" was ${info.status.toLowerCase()} in Meta, so I stopped looking after it.`);
    return;
  }
  if (info.name && info.name !== del.campaignName) { del.campaignName = info.name; await env.store.updateDelegation(del.id, { campaignName: info.name }); }

  // Owner in charge: a campaign the owner paused (or we never saw running) is left alone until they turn it on.
  const metaPaused = info.status === "PAUSED";
  // The owner asked Captain to pause this campaign: pause it (confirmed by Meta) and keep it paused while we manage it.
  if (await env.store.stopRequested?.(del)) {
    if (!metaPaused) {
      const fresh = (await env.store.delegations(m.workspaceId)).find((d) => d.id === del.id);
      if (!fresh || fresh.status !== "active" || fresh.metaCampaignId !== del.metaCampaignId || fresh.adAccountId !== del.adAccountId || fresh.consentedAt.getTime() !== del.consentedAt.getTime()) return;
      fence.allow(del.metaCampaignId);
      await confirmedPause(env, del.metaCampaignId);
    }
    await setDState(env, del, "owner_paused", "You asked Ozzy to keep this campaign paused. Take it back before restarting it.", {
      kind: "owner_paused", summary: `Meta confirmed the pause for "${label}". Your stop stays in effect while I manage it.`,
      evidence: { campaignId: del.metaCampaignId, metaStatus: "PAUSED", source: "studio" },
    });
    return;
  }
  const ours = del.state === "capped" || del.state === "held";
  if (metaPaused && !ours) {
    await setDState(env, del, "owner_paused", DELEGATION_REASONS.ownerPaused, { kind: "owner_paused", summary: `You paused "${label}" in Ads Manager, so I'm leaving it alone.`, evidence: { metaStatus: info.status } });
    return;
  }
  if (!metaPaused && (del.state === "owner_paused" || del.state === "pending" || del.state === "blocked")) {
    await setDState(env, del, "running", null, del.state === "owner_paused" ? { kind: "owner_resumed", summary: `"${label}" is running again, so I'm looking after it again.` } : undefined);
  }

  // Fence: the campaign's own ad sets (+ ads, below) are the only other ids this module may write to.
  const adSets = await listAdSets(graph, { campaignId: del.metaCampaignId }, env.signal);
  fence.add(...adSets.map((a) => a.id));
  // A Captain hard daily maximum lowers the ceiling so Meta's documented worst case (budget x 1.75) stays under it.
  const ceiling = max ? Math.min(effectiveCeilingMinor(del.dailyBudgetCeilingMinor, m.monthlyLimitMinor), captainDailyBudgetMinor(max.dailyMaxMinor))
    : effectiveCeilingMinor(del.dailyBudgetCeilingMinor, m.monthlyLimitMinor);
  const plan = planBudgetCeiling({ ceilingMinor: ceiling, campaignDailyBudgetMinor: info.dailyBudgetMinor, campaignLifetimeBudgetMinor: info.lifetimeBudgetMinor, adSets: adSets.map((a) => ({ id: a.id, dailyBudgetMinor: a.dailyBudgetMinor, lifetimeBudgetMinor: a.lifetimeBudgetMinor, active: a.status === "ACTIVE" })) });

  const pause = async (state: DelegationState, reason: string, summary: string, kind: ActionInput["kind"], evidence?: Record<string, unknown>) => {
    if (!metaPaused) { fence.allow(del.metaCampaignId); await setStatus(graph, del.metaCampaignId, "PAUSED", env.signal); }
    await setDState(env, del, state, reason, { kind, summary, evidence });
  };
  /** Lower (never raise) the daily budget to the owner's ceiling. */
  const lower = async () => {
    if (!plan.ok) return;
    for (const ch of plan.changes) {
      const id = ch.kind === "campaign" ? del.metaCampaignId : ch.id;
      fence.allow(id);
      if (ch.kind === "campaign") await setCampaignDailyBudget(graph, id, ch.toMinor, env.signal);
      else await setDailyBudget(graph, id, ch.toMinor, env.signal);
      await env.act({ role: "launch", kind: "budget_set", metaObjectId: id, dedupeKey: `${del.id}:budget:${id}:${ch.toMinor}`,
        summary: `Lowered "${label}" from ${money(m, ch.fromMinor)} to ${money(m, ch.toMinor)} a day to stay inside the ceiling you set.`, evidence: { fromMinor: ch.fromMinor, toMinor: ch.toMinor, ceilingMinor: ceiling } });
    }
  };

  if (!plan.ok) {
    await pause("held", `${DELEGATION_REASONS.unverified} (${plan.reason})`, `Paused "${label}": ${plan.reason} I can't keep it inside your daily ceiling, so I stopped it to be safe.`, "service_paused", { reason: plan.reason, ceilingMinor: ceiling });
    return;
  }

  // Spend we couldn't measure is unknown, not zero: a running campaign is paused until Meta answers; a paused one stays paused.
  const mine = ctx.spend.byId.get(del.id) ?? { spendMinor: 0, known: false };
  if (!(mine.known && ctx.komendlyKnown)) {
    if (!metaPaused) await pause("held", DELEGATION_REASONS.unverified, `Paused "${label}": Meta didn't report spend clearly, so I can't check it against your monthly limit. It resumes by itself once Meta answers.`, "service_paused", { delegatedSpendKnown: mine.known, komendlySpendKnown: ctx.komendlyKnown });
    return;
  }

  // Shared monthly limit: Komendly campaign + every delegated campaign.
  const total = ctx.komendlyMtdMinor + ctx.spend.totalMinor;
  const guard = budgetGuard({ monthToDateMinor: total, monthlyLimitMinor: m.monthlyLimitMinor, currency: m.currency });
  if (guard.action === "cap") {
    await pause("capped", DELEGATION_REASONS.capped, `Paused "${label}": this month's ad budget is used up (${money(m, total)} of ${money(m, m.monthlyLimitMinor)} across all your campaigns).`, "capped", { monthToDateMinor: total, monthlyLimitMinor: m.monthlyLimitMinor });
    return;
  }

  // Captain hard daily maximum: today's MEASURED spend (account time zone) at or over it pauses until the next account day.
  if (max) {
    const tz = ctx.account.timezone;
    const today = dayKey(now, tz);
    const maxReason = dailyMaxReachedReason(max.dailyMaxMinor, m.currency);
    const atMax = del.state === "held" && del.stateReason === maxReason;
    const pauseDay = async () => {
      const at = (await Promise.all((["capped", "service_paused"] as const).map((k) => env.store.lastActionAt?.(m.workspaceId, k, del.metaCampaignId) ?? null)))
        .reduce<Date | null>((x, y) => (y && (!x || y > x) ? y : x), null);
      return at ? dayKey(at, tz) : null;
    };
    if (atMax) {
      const on = await pauseDay();
      if (!on || on >= today) return; // not before the next account day (or we can't tell when it was paused)
    }
    let spent = mine.todayMinor ?? null;
    // Paused by the team on an earlier account day and Meta confirms it is still paused: it can't have spent today.
    if (spent === null && metaPaused && ours) {
      const on = await pauseDay();
      if (on && on < today) spent = 0;
    }
    if (spent !== null && spent >= max.dailyMaxMinor) {
      await pause("held", maxReason, `Paused "${label}": today's measured spend (${money(m, spent)}) reached your hard daily maximum of ${money(m, max.dailyMaxMinor)}. It starts again tomorrow (ad account time zone).`, "capped",
        { todaySpendMinor: spent, dailyMaxMinor: max.dailyMaxMinor, day: today, timezone: tz, evidence: "measured", proposalId: max.proposalId });
      if (!atMax) await env.notify?.(`"${label}": ${maxReason}`);
      return;
    }
    // Unknown today: never read as zero. A paused campaign stays paused; a running one keeps its (already bounded) budget.
    if (spent === null && metaPaused) return;
  }

  await lower(); // before a paused campaign is switched on, and every tick for a running one
  if (metaPaused) { // ours (checked above): resume only what we paused, now that spend is verified and the limit has room
    fence.allow(del.metaCampaignId);
    await setStatus(graph, del.metaCampaignId, "ACTIVE", env.signal);
    const wasCapped = del.state === "capped";
    await setDState(env, del, "running", null, { kind: wasCapped ? "uncapped" : "owner_resumed", summary: wasCapped ? `"${label}" is running again: ${money(m, m.monthlyLimitMinor - total)} of this month's budget is left.` : `"${label}" is running again.` });
    return;
  }

  // Daily analyst: pause clearly losing lead ads. Other objectives get budget/limit guarding only (leads are the only signal we read).
  const day = dayKey(now, ctx.account.timezone);
  if (info.objective === "OUTCOME_LEADS" && del.lastAnalyzedOn !== day) {
    await analyzeOne(env, del, fence, ctx, ceiling, day);
    del.lastAnalyzedOn = day;
    await env.store.updateDelegation(del.id, { lastAnalyzedOn: day, lastCheckedAt: now });
  } else {
    await env.store.updateDelegation(del.id, { lastCheckedAt: now });
  }
}

async function analyzeOne(env: DelegationEnv, del: TeamDelegation, fence: Fence, ctx: DelegationRunCtx, ceiling: number, day: string): Promise<void> {
  const { m, now, graph } = env;
  const label = del.campaignName ?? del.metaCampaignId;
  const ads = await listAds(graph, { campaignId: del.metaCampaignId }, env.signal);
  fence.add(...ads.map((a) => a.id));
  const byId = new Map(ads.map((a) => [a.id, a]));
  const since = dayKey(new Date(now.getTime() - 13 * 86_400_000), ctx.account.timezone);
  const rows = await fetchDailyAdInsights(graph, m.adAccountId, del.metaCampaignId, since, day, env.signal, ctx.account.currency);
  const stats = new Map<string, AdStats>();
  for (const ad of ads) {
    stats.set(ad.id, { metaAdId: ad.id, adId: ad.id, label: ad.name || ad.id, launchedAt: ad.createdTime ? new Date(ad.createdTime) : new Date(0), active: ad.effectiveStatus === "ACTIVE", spendMinor: 0, impressions: 0, clicks: 0, leads: 0 });
  }
  for (const r of rows) {
    const s = stats.get(r.metaAdId);
    if (!s) continue; // insights for an ad that isn't in this campaign's list: ignored
    s.spendMinor += r.spendMinor; s.impressions += r.impressions; s.clicks += r.clicks; s.leads += r.leads;
  }
  const decisions = decideOptimizations([...stats.values()], { now, dailyBudgetMinor: ceiling, currency: m.currency, freshAvailable: 0 });
  for (const dec of decisions) {
    const adId = dec.kind === "pause" ? dec.adId ?? "" : "";
    if (dec.kind !== "pause" || !byId.has(adId) || byId.get(adId)!.effectiveStatus !== "ACTIVE") continue;
    fence.allow(adId);
    await setStatus(graph, adId, "PAUSED", env.signal);
    await env.act({ role: "analyst", kind: "ad_paused", metaObjectId: adId, dedupeKey: `${del.id}:pause:${adId}`, summary: `Paused "${dec.label}" in "${label}". ${dec.reason}`, evidence: { ...dec.evidence, windowDays: 14, since, until: day } });
  }
}

// ---------- revoke / cancel ----------

/** pause-before-revoke: pause (unless the owner chose keep running) and only then release the campaign. Throws when the pause fails (retried). */
export async function finishRevoke(env: DelegationEnv, del: TeamDelegation, by?: string | null): Promise<void> {
  const label = del.campaignName ?? del.metaCampaignId;
  if (del.keepRunningOnCancel) {
    await endDelegation(env, del, "released", null, `I let go of "${label}". It keeps running as it is, as you chose.`, by);
    return;
  }
  try {
    const info = await readCampaignInfo(env.graph, del.metaCampaignId, env.signal);
    if (info.status !== "PAUSED" && info.status !== "DELETED" && info.status !== "ARCHIVED") {
      new Fence(del.metaCampaignId).allow(del.metaCampaignId);
      await setStatus(env.graph, del.metaCampaignId, "PAUSED", env.signal);
    }
  } catch (e) {
    if (!isGone(e)) {
      if (!isMetaAuthError(e)) await env.act({ role: "launch", kind: "service_paused", outcome: "failed", metaObjectId: del.metaCampaignId, summary: `Tried to pause "${label}" before letting go, but Meta answered: ${errMsg(e).slice(0, 120)}. I'll try again.`, dedupeKey: `${del.id}:revoke_failed:${env.tickKey}` });
      throw e; // not released until the pause is confirmed
    }
  }
  await endDelegation(env, del, "released", null, `I paused "${label}" and let go of it.`, by);
}

/**
 * The team is stopping (safety switch, owner pause/stop, cancel, refund, suspension, disconnect): pause each delegated
 * campaign, or leave it running + release it when the owner chose keepRunningOnCancel and this is a cancel. Throws the first
 * non-auth error after trying all (so the tick/job retries); campaigns that couldn't be paused stay unchanged and recorded.
 */
export async function stopDelegations(env: DelegationEnv, dels: TeamDelegation[], code: string): Promise<void> {
  let firstError: unknown;
  for (const del of dels) {
    const label = del.campaignName ?? del.metaCampaignId;
    try {
      if (del.status === "revoking") { await finishRevoke(env, del); continue; }
      if (del.status !== "active") continue;
      const plan = delegationStopPlan(code, del.keepRunningOnCancel);
      if (!plan.pause) {
        await endDelegation(env, del, "released", null, `You ended the service, so I let go of "${label}". It keeps running as it is, as you chose.`);
        continue;
      }
      if (del.state === "held" || del.state === "owner_paused" || del.state === "capped") {
        if (plan.revoke) await endDelegation(env, del, "released", null, `You ended the service, so I let go of "${label}" (it was already paused).`);
        continue;
      }
      let wasPaused = false;
      try {
        wasPaused = (await readCampaignInfo(env.graph, del.metaCampaignId, env.signal)).status === "PAUSED";
      } catch (e) {
        if (!isGone(e)) throw e;
        wasPaused = true;
      }
      if (!wasPaused) {
        new Fence(del.metaCampaignId).allow(del.metaCampaignId);
        await setStatus(env.graph, del.metaCampaignId, "PAUSED", env.signal);
      }
      if (plan.revoke) await endDelegation(env, del, "released", null, `You ended the service, so I paused "${label}" and let go of it.`);
      else await setDState(env, del, "held", DELEGATION_REASONS.held, { kind: "service_paused", summary: `Paused "${label}" with the rest of your ads.` });
    } catch (e) {
      if (isMetaAuthError(e)) throw e;
      firstError ??= e;
      await env.act({ role: "launch", kind: "service_paused", outcome: "failed", metaObjectId: del.metaCampaignId, summary: `Tried to pause "${label}" but Meta answered: ${errMsg(e).slice(0, 120)}. I'll try again.`, dedupeKey: `${del.id}:stop_failed:${env.tickKey}` });
    }
  }
  if (firstError) throw firstError;
}
