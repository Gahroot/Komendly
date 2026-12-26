// Ozzy's AI marketing team: campaign operations (prd.md R2 launch, R3 budget protection, R4 measurement, R5 analyst).
// Growth system `team_ops` (AdsFeatureFlag sys_team_ops, missing = off; the kill switch team_ops_kill still pauses
// everything when the loop is off). Every 15 min, single replica. No AI: every decision is a rule from
// src/lib/ads/team/contracts.ts. Every Meta write is recorded as a MarketingAction (dedupeKey makes retried ticks quiet).
// Only objects in the mandate's ad account that Komendly created (mandate ids / MetaPublish rows) are ever touched.
// The monthly limit is read-only here: nothing in this file writes monthlyLimitMinor.
import { withHomes } from "../../../src/lib/ads/client-workspaces";
import { delegatedStopKey } from "../../../src/lib/ads/team/delegation";
import { accountReadiness } from "../../../src/lib/ads/meta/readiness";
import {
  createLeadAd, createLeadAdSet, createLeadCampaign, createLeadForm, fetchAccountInsights, fetchAdStatuses, fetchDailyAdInsights, GraphClient,
  isMetaAuthError, listCampaignAdSets, pageToken, readAccount, readCampaign, readCampaignInfo, setDailyBudget, setSpendCap, setStatus,
  TEAM_ADSET_NAMES, type DailyAdRow, type TeamAccount,
} from "../../../src/lib/ads/meta/core/team-graph";
import { placementGroupForRatio, type PlacementGroup } from "../../../src/lib/ads/meta/core/mapping";
import { uploadViaGraph } from "../../../src/lib/ads/meta/core/graph-publisher";
import { PARTNER_RECONNECT_REASON } from "../../../src/lib/ads/meta/core/partner";
import type { FetchLike, MetaMedia, StoredMetaToken, UploadedMedia } from "../../../src/lib/ads/meta/core/types";
import { subscribePageToLeadgen } from "../../../src/lib/ads/leads/alert";
import {
  budgetGuard, campaignSpendCap, currencyProblem, dailyBudgetMinor, dayKey, decideOptimizations, monthKey, specialAdCategory, splitDailyBudget, stopVerdict,
  TARGET_ACTIVE_ADS, TEAM_EVENTS, TEAM_KILL_FLAG, TEAM_LIMIT_BELOW_SPEND_REASON, TEAM_OWNER_PAUSED_REASON, TEAM_PAUSE_JOB, TEAM_SYSTEM_KEY, formatMoney,
  type AdStats, type MandateState, type StopCode, type TeamActionKind, type TeamRole,
} from "../../../src/lib/ads/team/contracts";
import { runDelegations, stopDelegations, type DelegationEnv, type DelegationStore } from "./team-delegation";
import { canSelfManage } from "../../../src/lib/ads/billing-config";
import {
  CAPTAIN_DAILY_MAX_EVENT, captainDailyBudgetMinor, captainGoverns, dailyMaxReachedReason, foldCaptainMaxima, isSalesOnlyMandate, managementAllowed, NO_CAPTAIN_MAXIMA, splitWithin, type CaptainDailyMax, type CaptainMaxima,
} from "../../../src/lib/ads/team/captain-max";
import { classifyIndustry } from "../../../src/lib/ads/industries";
import { isoWeekKey } from "../../../src/lib/ads/weekly-drop";
import { recordSystemRun, systemEnabled } from "../../../src/lib/growth/systems";
import type { Prisma } from "@prisma/client";
import type { Db } from "../db";
import { ownBusiness, ownRunWhere } from "../captain/own-business";
import { errMsg, log } from "../log";
import { defaultTeamNotify } from "./team-notice";
import type { Storage } from "../storage/s3";
import { PermanentJobError, type JobContext } from "./context";
import { workspaceToken } from "./publish-meta";
import { startWeeklyRun } from "./weekly";

export { TEAM_PAUSE_JOB };

const SYSTEM = TEAM_SYSTEM_KEY;
const FEED_RATIOS = ["4:5", "1:1"] as const;
const VIDEO_URL_TTL_SECONDS = 3600;
export const OWNER_PAUSED_REASON = TEAM_OWNER_PAUSED_REASON;
export const NO_ADS_REASON = "Creative Studio is making your first ads. The team launches as soon as they're ready.";
export const UNVERIFIED_REASON = "The team couldn't verify your ad spend with Meta just now, so it paused your ads to be safe. They turn back on by themselves as soon as Meta answers. Meta's spend cap still protects your budget.";
/** The Captain daily maximum can't be split over the campaign's ad sets at Meta's minimum budget each. */
export const DAILY_MAX_TOO_SMALL_REASON = "Your hard daily maximum is too small to run this campaign's ad sets at Meta's minimum budget, so the team paused it. Ask Ozzy for a higher daily maximum.";
const RECONNECT_REASON = "Meta asked us to reconnect. Reconnect Meta on your team page so the team can keep working. Meta's spend cap still protects your budget.";

// ---------- store (Prisma in production, in-memory in tests) ----------

export interface TeamMandate {
  id: string; workspaceId: string; status: string; state: string; stateReason: string | null;
  monthlyLimitMinor: number; currency: string; zips: string[]; leadEmail?: string | null; privacyUrl: string | null; adAccountId: string; pageId: string;
  authorizedAt: Date; leadFormId: string | null; campaignId: string | null; spendBeforeMonthMinor: number | null; capMonth: string | null;
  spendCapMinor: number | null; launchedAt: Date | null; lastCheckedAt: Date | null; lastAnalyzedOn: string | null;
  /** Last measured lifetime spend of the Komendly campaign; empty insights after a measured spend read as "unknown". */
  lastLifetimeSpendMinor?: number | null;
  workspace: { ownerId: string; adsPlan: string; subscriptionStatus: string; suspendedAt: Date | null };
}
export type MandatePatch = Partial<Pick<TeamMandate, "state" | "stateReason" | "leadFormId" | "campaignId" | "spendBeforeMonthMinor" | "capMonth" | "spendCapMinor" | "launchedAt" | "lastCheckedAt" | "lastAnalyzedOn" | "lastLifetimeSpendMinor">>;
export interface ReadyAsset { ratio: string; storageKey: string; mime: string }
export interface ReadyAd { id: string; headline: string; body: string | null; cta: string | null; assets: ReadyAsset[] }
export interface PublishRow { adId: string; ratio: string | null; metaAdId: string | null; adSetId: string | null; status: string; createdAt: Date; headline: string }
export interface ActionInput { workspaceId: string; role: TeamRole; kind: TeamActionKind; summary: string; outcome?: "done" | "failed" | "skipped"; evidence?: Record<string, unknown>; metaObjectId?: string | null; dedupeKey: string }
export interface Brand { name: string | null; website: string | null; niche: string | null; screenText: string }

export interface TeamStore extends Partial<DelegationStore> {
  killSwitch(): Promise<boolean>;
  mandates(): Promise<TeamMandate[]>;
  mandate(workspaceId: string): Promise<TeamMandate | null>;
  /** null = not connected. Throws when the token is unusable (expired/undecryptable). */
  token(workspaceId: string, now: Date): Promise<StoredMetaToken | null>;
  /** True when the workspace runs on Komendly's partner token (Komendly reconnects it, not the owner). */
  viaPartner?(workspaceId: string): Promise<boolean>;
  brand(workspaceId: string): Promise<Brand>;
  readyAds(workspaceId: string, excludeAdIds: string[], limit: number): Promise<ReadyAd[]>;
  media(ad: ReadyAd, asset: ReadyAsset): Promise<MetaMedia>;
  updateMandate(id: string, patch: MandatePatch): Promise<void>;
  /** Insert unless dedupeKey exists; true when inserted. */
  action(a: ActionInput): Promise<boolean>;
  /** Newest action of this kind (for one Meta object when given). */
  lastActionAt(workspaceId: string, kind: TeamActionKind, metaObjectId?: string): Promise<Date | null>;
  /** Captain hard daily maximum records (AdsEvent CAPTAIN_DAILY_MAX_EVENT props), newest first. Missing = no records. */
  captainMaxRecords?(workspaceId: string): Promise<unknown[]>;
  event(name: string, workspaceId: string, userId: string | null, props: Record<string, unknown>): Promise<void>;
  publishRows(workspaceId: string, campaignId: string): Promise<PublishRow[]>;
  recordPublish(r: { adId: string; ratio: string; metaAdId: string | null; campaignId: string; adSetId: string; adAccountId: string; status: "published" | "failed"; error?: string | null }): Promise<void>;
  upsertPerf(workspaceId: string, rows: Array<DailyAdRow & { adId: string | null; status: string | null }>): Promise<void>;
  /** Ask Creative Studio for ads now (weekly drop). Returns true when a run was started. */
  requestDrop(m: TeamMandate, now: Date): Promise<boolean>;
}

/** Owner notice when the team pauses or needs them (Terms: "We email you whenever we pause your ads and say why"). */
export type TeamNotify = (n: { to: string; workspaceId: string; state: MandateState; reason: string; teamUrl: string }) => Promise<void>;

export interface TeamDeps { db?: Db; store: TeamStore; fetch?: FetchLike; now?: () => Date; graphVersion?: string; appUrl?: string; signal?: AbortSignal; notify?: TeamNotify }

/** States that change what the owner's money is doing or need the owner: each change sends one email. */
const NOTIFY_STATES = new Set<MandateState>(["capped", "paused", "stopped", "needs_reconnect", "blocked"]);

/** team_pause reason codes (web: stop.ts / rules.ts) -> owner-facing text. */
const PAUSE_REASONS: Record<string, string> = {
  owner_paused: "You paused your ads.",
  meta_disconnect: "You disconnected Meta, so the team paused your ads.",
  suspended: "Your account is on hold, so the team paused your ads.",
  subscription_ended: "Your team subscription ended, so the team paused your ads.",
  refund: "Your payment was refunded, so the team paused your ads.",
  limit_below_spend: TEAM_LIMIT_BELOW_SPEND_REASON,
};

async function notifyOwner(d: TeamDeps, m: TeamMandate, state: MandateState, reason: string): Promise<void> {
  // Partner connection expired: Komendly reconnects, so the founder gets the notice (with the admin page), not the owner.
  const partner = state === "needs_reconnect" && reason === PARTNER_RECONNECT_REASON;
  if (!d.notify || (!partner && !m.leadEmail)) return;
  try {
    if (partner) {
      await d.notify({ to: process.env.ADMIN_NOTIFY_EMAIL?.trim() || "nolan@komendly.com", workspaceId: m.workspaceId, state, reason: `Partner token expired for workspace ${m.workspaceId}: click "Reconnect via partner access" (one reconnect renews every partner workspace).`, teamUrl: `${appUrl(d)}/admin/ads/workspaces/${m.workspaceId}` });
      return;
    }
    await d.notify({ to: m.leadEmail!, workspaceId: m.workspaceId, state, reason, teamUrl: `${appUrl(d)}/ads/team` });
  } catch (e) {
    log("warn", "team notice email failed", { workspaceId: m.workspaceId, state, error: errMsg(e) });
  }
}

// ---------- helpers ----------

function graphVersion(d: TeamDeps): string {
  return d.graphVersion ?? (process.env.META_GRAPH_VERSION || "v25.0");
}
function graphFor(d: TeamDeps, token: string): GraphClient {
  return new GraphClient({ accessToken: token, version: graphVersion(d), fetch: d.fetch });
}
function appUrl(d: TeamDeps): string {
  return (d.appUrl ?? (process.env.LIFECYCLE_APP_URL || process.env.NEXT_PUBLIC_APP_URL || "https://www.komendly.com")).replace(/\/$/, "");
}
const shortHash = (s: string) => {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

class Ctx {
  actions = 0;
  /** Set by operate(): the ad account and this month's spend of the Komendly campaign (delegations share the same limit). */
  account: TeamAccount | null = null;
  komendly: { mtdMinor: number; known: boolean } | null = null;
  /** Captain hard daily maximums for this mandate's ad account (src/lib/ads/team/captain-max.ts), read once per tick. */
  maxima: CaptainMaxima = NO_CAPTAIN_MAXIMA;
  constructor(readonly d: TeamDeps, readonly m: TeamMandate, readonly now: Date) {}
  /** Per-tick key: a retried tick (same lastCheckedAt) dedupes; the next tick gets new keys. */
  get tickKey(): string {
    return `${this.m.id}:${this.m.lastCheckedAt?.getTime() ?? 0}`;
  }
  async act(a: Omit<ActionInput, "workspaceId">): Promise<void> {
    if (await this.d.store.action({ ...a, workspaceId: this.m.workspaceId })) this.actions++;
  }
  async patch(p: MandatePatch): Promise<void> {
    Object.assign(this.m, p);
    await this.d.store.updateMandate(this.m.id, p);
  }
  /** State change + one owner-facing action when the state (or blocked reason) actually changes. */
  async setState(state: MandateState, reason: string | null, a?: { role: TeamRole; kind: TeamActionKind; metaObjectId?: string | null; evidence?: Record<string, unknown> }): Promise<void> {
    const changed = this.m.state !== state || (state === "blocked" && this.m.stateReason !== reason);
    if (!changed) {
      if (this.m.stateReason !== reason) await this.patch({ stateReason: reason });
      return;
    }
    const key = `${this.tickKey}:${a?.kind ?? "state"}:${state}:${shortHash(reason ?? "")}`;
    await this.patch({ state, stateReason: reason });
    if (a) await this.act({ ...a, summary: reason ?? `State: ${state}`, dedupeKey: key });
    if (reason && NOTIFY_STATES.has(state) && a?.kind !== "owner_paused") await notifyOwner(this.d, this.m, state, reason);
  }
}

class NeedsReconnect extends Error {}

/** needs_reconnect reason: partner connections are Komendly's to fix, so the owner isn't asked to reconnect. */
async function reconnectReason(d: TeamDeps, workspaceId: string): Promise<{ reason: string; partner: boolean }> {
  const partner = await d.store.viaPartner?.(workspaceId).catch(() => false) ?? false;
  return { reason: partner ? PARTNER_RECONNECT_REASON : RECONNECT_REASON, partner };
}

export interface TeamOpsTick { enabled: boolean; mandates: number; actions: number; errors: number }

// ---------- tick ----------

export async function teamOpsTick(d: TeamDeps): Promise<TeamOpsTick> {
  const out: TeamOpsTick = { enabled: false, mandates: 0, actions: 0, errors: 0 };
  const kill = await d.store.killSwitch();
  const enabled = d.db ? await systemEnabled(d.db, SYSTEM) : true;
  if (!enabled && !kill) return out; // off: no cycle, no heartbeat (the kill switch still pauses)
  out.enabled = true;
  const now = d.now?.() ?? new Date();
  const errors: string[] = [];
  try {
    for (const m of await d.store.mandates()) {
      out.mandates++;
      const c = new Ctx(d, m, now);
      try {
        await runMandate(c, kill);
      } catch (e) {
        out.errors++;
        errors.push(`${m.workspaceId}: ${errMsg(e)}`.slice(0, 200));
      }
      out.actions += c.actions;
    }
  } catch (e) {
    errors.push(errMsg(e));
  }
  if (d.db) await recordSystemRun(d.db, SYSTEM, { ok: errors.length === 0, outputs: out.actions, error: errors.join("; ") || null }, now);
  return out;
}

async function runMandate(c: Ctx, kill: boolean): Promise<void> {
  const { m, d, now } = c;
  let token: StoredMetaToken | null = null;
  let tokenBad = false;
  try {
    token = await d.store.token(m.workspaceId, now);
  } catch {
    tokenBad = true;
  }
  const ws = m.workspace;
  // Captain records decide whether a self-managing plan (Ad Department) may be operated at all, and cap every daily budget.
  let maximaError: unknown = null;
  try {
    c.maxima = await loadCaptainMaxima(d, m);
  } catch (e) {
    maximaError = e;
  }
  const plan = { adsPlan: ws.adsPlan, subscriptionStatus: ws.subscriptionStatus, suspendedAt: null };
  const verdict = stopVerdict({
    killSwitch: kill,
    mandateStatus: m.status === "paused" || m.status === "stopped" ? m.status : "active",
    // Team plan: unchanged. Ad Department: only while a Captain daily maximum governs the mandate (unreadable = don't stop, don't operate).
    // A no-lead mandate (Captain sales launch / turn-on) is governed by the daily maximums on the campaigns it handed to the team.
    subscriptionLive: maximaError ? canSelfManage(plan) : managementAllowed(plan, captainGoverns(m, c.maxima)),
    suspended: !!ws.suspendedAt,
    metaConnected: !!token || tokenBad,
  });
  try {
    if (tokenBad) throw new NeedsReconnect();
    if (verdict.stop) return await stopMandate(c, verdict, token);
    if (maximaError) throw maximaError; // never operate without knowing the owner's hard daily maximum
    const graph = graphFor(d, token!.accessToken);
    let primary: unknown = null;
    try {
      if (!m.launchedAt) await launch(c, graph, token!);
      else if (!isSalesOnlyMandate(m)) await operate(c, graph);
      // No-lead mandate (Captain sales launch or "turn these ads back on": launchedAt set, campaignId null): no lead campaign of
      // its own, never launched; only its delegated campaigns are operated below.
    } catch (e) {
      if (e instanceof NeedsReconnect || isMetaAuthError(e)) throw e;
      primary = e; // the Komendly campaign failed (already held closed where it matters); delegated campaigns still get their checks
    }
    const delegated = await operateDelegations(c, graph).catch((e) => { if (isMetaAuthError(e)) throw e; return e; });
    if (primary || delegated) throw primary ?? delegated;
  } catch (e) {
    if (e instanceof NeedsReconnect || isMetaAuthError(e)) {
      await c.setState("needs_reconnect", (await reconnectReason(d, m.workspaceId)).reason, { role: "director", kind: "needs_reconnect" });
      return;
    }
    throw e;
  } finally {
    await c.patch({ lastCheckedAt: now });
  }
}

async function stopMandate(c: Ctx, v: { state: MandateState; reason: string; code: StopCode }, token: StoredMetaToken | null): Promise<void> {
  const { m } = c;
  const { state, reason } = v;
  const graph = token ? graphFor(c.d, token.accessToken) : null;
  let failure: unknown = null;
  if (m.state !== state) { // already stopped this way = the campaign was paused when we got here
    let paused = true;
    if (m.campaignId && graph && m.launchedAt) {
      try {
        await setStatus(graph, m.campaignId, "PAUSED", c.d.signal);
      } catch (e) {
        if (isMetaAuthError(e)) throw e;
        // Fail closed, loudly: the stop is NOT marked done, so the next tick retries; the owner/ops see the failed attempt.
        paused = false;
        failure = e;
        await c.act({ role: "launch", kind: "service_paused", outcome: "failed", metaObjectId: m.campaignId, evidence: { code: v.code, error: errMsg(e).slice(0, 200) },
          summary: `Tried to pause your campaign (${reason.replace(/\.$/, "")}) but Meta answered: ${errMsg(e).slice(0, 120)}. I'll try again in 15 minutes. Meta's spend cap still holds.`, dedupeKey: `${c.tickKey}:stop_failed` });
      }
    }
    if (paused) {
      await c.setState(state, reason, { role: "launch", kind: state === "needs_reconnect" ? "needs_reconnect" : "service_paused", metaObjectId: m.campaignId });
      if (m.campaignId) await c.d.store.event(TEAM_EVENTS.paused, m.workspaceId, null, { campaignId: m.campaignId, state, by: "engine" });
    }
  } else if (m.stateReason !== reason) {
    await c.patch({ stateReason: reason });
  }
  if (graph && state !== "needs_reconnect") await stopDelegationsFor(c, graph, v.code).catch((e) => { if (isMetaAuthError(e)) throw e; failure ??= e; });
  if (failure) throw failure;
}

/** Delegated campaigns follow the same stop (pause, or release per the owner's keepRunningOnCancel choice on cancel). */
async function stopDelegationsFor(c: Ctx, graph: GraphClient, code: string): Promise<void> {
  const dels = (await c.d.store.delegations?.(c.m.workspaceId)) ?? [];
  if (dels.length) await stopDelegations(delegationEnv(c, graph), dels, code);
}

function delegationEnv(c: Ctx, graph: GraphClient): DelegationEnv {
  return { m: c.m, now: c.now, signal: c.d.signal, graph, store: c.d.store as DelegationStore, act: (a) => c.act(a), tickKey: c.tickKey,
    captain: c.maxima, notify: (reason) => notifyOwner(c.d, c.m, "paused", reason) };
}

async function loadCaptainMaxima(d: TeamDeps, m: TeamMandate): Promise<CaptainMaxima> {
  if (!d.store.captainMaxRecords) return NO_CAPTAIN_MAXIMA;
  return foldCaptainMaxima(await d.store.captainMaxRecords(m.workspaceId), m.adAccountId, m.currency);
}

/** The mandate's total daily budget: the monthly pacing, never above the Captain budget for the hard daily maximum. */
function teamDailyTotal(c: Ctx): number {
  const base = dailyBudgetMinor(c.m.monthlyLimitMinor);
  const max = c.maxima.mandate;
  return max ? Math.min(base, captainDailyBudgetMinor(max.dailyMaxMinor)) : base;
}
/** Per ad set budgets. Under a Captain maximum the split never goes over the total (null = it can't fit at Meta's minimum). */
function adSetBudgets(c: Ctx, n: number): number[] | null {
  return c.maxima.mandate ? splitWithin(teamDailyTotal(c), n) : splitDailyBudget(teamDailyTotal(c), n);
}
/** Meta campaign spending limit (lifetime): this month's cap, and never above the total Captain approved for a fresh launch. */
function teamSpendCap(c: Ctx, spendBeforeMonthMinor: number): number {
  const cap = campaignSpendCap(spendBeforeMonthMinor, c.m.monthlyLimitMinor);
  const total = c.maxima.mandate?.totalCapMinor;
  return total ? Math.min(cap, total) : cap;
}


/** Existing campaigns the owner delegated (MarketingDelegation rows): the only external objects the team ever touches. */
async function operateDelegations(c: Ctx, graph: GraphClient): Promise<unknown> {
  const { m, d } = c;
  if (!d.store.delegations || !d.store.updateDelegation) return null;
  const dels = await d.store.delegations(m.workspaceId);
  if (!dels.length) return null;
  let account = c.account;
  if (!account) {
    try {
      account = await readAccount(graph, m.adAccountId, d.signal);
    } catch (e) {
      if (isMetaAuthError(e)) throw e;
      account = null; // runDelegations leaves everything as is when it has no verified account
      await c.act({ role: "analyst", kind: "metrics_read", outcome: "failed", summary: "Couldn't read your ad account from Meta just now, so delegated campaigns were left exactly as they are.", evidence: { error: errMsg(e).slice(0, 200) }, dedupeKey: `${c.tickKey}:deleg_account_failed` });
      return e;
    }
  }
  const komendly = !m.launchedAt || !m.campaignId ? { mtdMinor: 0, known: true } : c.komendly ?? { mtdMinor: 0, known: false };
  const errors = await runDelegations(delegationEnv(c, graph), dels, account, komendly);
  return errors.length ? new Error(errors[0]) : null;
}

// ---------- launch (R2) ----------

function pickAssets(ad: ReadyAd): Array<{ group: PlacementGroup; asset: ReadyAsset }> {
  const feed = FEED_RATIOS.map((r) => ad.assets.find((a) => a.ratio === r)).find(Boolean);
  const story = ad.assets.find((a) => a.ratio === "9:16");
  const out: Array<{ group: PlacementGroup; asset: ReadyAsset }> = [];
  if (feed) out.push({ group: "feed", asset: feed });
  if (story) out.push({ group: placementGroupForRatio("9:16"), asset: story });
  return out;
}

async function launch(c: Ctx, graph: GraphClient, token: StoredMetaToken): Promise<void> {
  const { m, d, now } = c;
  const account = await readAccount(graph, m.adAccountId, d.signal);
  c.account = account;
  const cur = currencyProblem(account.currency, m.currency);
  if (cur) { // 2-decimal currencies only: refuse rather than miscompute a budget (nothing is created)
    await c.setState("blocked", cur, { role: "launch", kind: "blocked", evidence: { accountCurrency: account.currency, mandateCurrency: m.currency } });
    return;
  }
  const ready = accountReadiness({ id: account.id, name: account.name, status: account.status, hasPayment: account.hasPayment }, null);
  if (!ready.ok) {
    const issue = ready.issues[0]!;
    await c.setState("blocked", `${issue.text} (${issue.fixLabel}: ${issue.fixUrl})`, { role: "launch", kind: "blocked", evidence: { code: issue.code } });
    return;
  }
  const brand = await d.store.brand(m.workspaceId);
  const special = specialAdCategory(brand.screenText);
  if (special) {
    await c.setState("blocked", `Your business looks like it falls in Meta's special ad category "${special}". Meta restricts targeting there, so Ozzy's team can't run these campaigns. Your ads are still yours to use.`,
      { role: "strategy", kind: "blocked", evidence: { category: special } });
    return;
  }
  const existing = m.campaignId ? await d.store.publishRows(m.workspaceId, m.campaignId) : [];
  const done = new Set(existing.filter((r) => r.status === "published").map((r) => r.adId));
  const fresh = await d.store.readyAds(m.workspaceId, [...done], Math.max(0, TARGET_ACTIVE_ADS - done.size));
  const picks = fresh.filter((a) => pickAssets(a).length > 0);
  if (!done.size && !picks.length) {
    if (await d.store.requestDrop(m, now)) {
      await c.act({ role: "creative", kind: "drop_requested", summary: "Creative Studio started making your first ads.", dedupeKey: `${m.id}:drop:${isoWeekKey(now)}` });
    }
    await c.setState("blocked", NO_ADS_REASON, { role: "creative", kind: "blocked" });
    return;
  }

  // Lead form (Page token) + leadgen webhook subscription.
  const pToken = await pageToken(graph, m.pageId, d.signal);
  if (!m.leadFormId) {
    const pageGraph = graphFor(d, pToken);
    const privacyUrl = m.privacyUrl ?? `${appUrl(d)}/lead-privacy`;
    const formId = await createLeadForm(pageGraph, m.pageId, { name: `Ozzy team leads · ${brand.name ?? "your business"} · ${dayKey(now)}`, niche: brand.niche, privacyUrl, followUpUrl: brand.website }, d.signal);
    await c.patch({ leadFormId: formId });
    await c.act({ role: "launch", kind: "lead_form_created", summary: `Created your lead form${brand.niche ? ` with ${brand.niche.replace(/-/g, " ")} questions` : ""}.`, metaObjectId: formId, dedupeKey: `${m.id}:form:${formId}`, evidence: { privacyUrl } });
  }
  try {
    await subscribePageToLeadgen((u, init) => (d.fetch ?? fetch)(u, init), { pageToken: pToken, pageId: m.pageId, graphVersion: graphVersion(d) });
  } catch (e) {
    await c.act({ role: "leads", kind: "blocked", outcome: "failed", summary: "Couldn't switch on instant lead emails yet; leads still arrive in Meta's Leads Center.", evidence: { error: errMsg(e).slice(0, 200) }, dedupeKey: `${m.id}:leadgen_sub:${dayKey(now)}` });
  }

  // Campaign with the Meta-enforced spend cap (R3.1).
  const month = monthKey(now, account.timezone);
  if (!m.campaignId) {
    const cap = teamSpendCap(c, 0);
    const campaignId = await createLeadCampaign(graph, m.adAccountId, { name: `Ozzy's team · Leads · ${brand.name ?? "Komendly"}`, spendCapMinor: cap }, d.signal);
    await c.patch({ campaignId, capMonth: month, spendBeforeMonthMinor: 0, spendCapMinor: cap });
    await c.act({ role: "launch", kind: "spend_cap_set", summary: `Set Meta's spend cap so this month can't go over ${formatMoney(m.monthlyLimitMinor, m.currency)}.`, metaObjectId: campaignId, evidence: { spendCapMinor: cap, month }, dedupeKey: `${m.id}:cap:${campaignId}:${month}` });
  }
  const campaignId = m.campaignId!;

  // Ad sets by placement (feed, plus Stories/Reels when we have 9:16), daily budget split (R2).
  const groups = new Set<PlacementGroup>(["feed"]);
  for (const a of picks) for (const p of pickAssets(a)) groups.add(p.group);
  for (const r of existing) if (r.ratio === "9:16") groups.add("stories_reels");
  const current = await listCampaignAdSets(graph, campaignId, d.signal);
  const adSets = new Map<PlacementGroup, string>();
  let groupList = [...groups];
  let budgets = adSetBudgets(c, groupList.length);
  // A small hard daily maximum fits one ad set only: run the feed alone rather than overshoot the maximum.
  if (!budgets && groupList.length > 1 && !current.some((s) => s.name === TEAM_ADSET_NAMES.stories_reels)) {
    groupList = ["feed"];
    budgets = adSetBudgets(c, 1);
  }
  if (!budgets) {
    await c.setState("blocked", DAILY_MAX_TOO_SMALL_REASON, { role: "launch", kind: "blocked", evidence: { dailyMaxMinor: c.maxima.mandate?.dailyMaxMinor ?? null } });
    return;
  }
  for (const [i, g] of groupList.entries()) {
    const found = current.find((s) => s.name === TEAM_ADSET_NAMES[g]);
    if (found) { adSets.set(g, found.id); continue; }
    const id = await createLeadAdSet(graph, m.adAccountId, { name: TEAM_ADSET_NAMES[g], campaignId, pageId: m.pageId, dailyBudgetMinor: budgets[i]!, zips: m.zips, group: g }, d.signal);
    adSets.set(g, id);
    await c.act({ role: "launch", kind: "budget_set", summary: `${g === "feed" ? "Feed" : "Stories & Reels"} ad set: ${formatMoney(budgets[i]!, m.currency)} a day, people 18+ in your ${m.zips.length} ZIP code${m.zips.length === 1 ? "" : "s"}.`, metaObjectId: id, evidence: { dailyBudgetMinor: budgets[i]!, zips: m.zips.length }, dedupeKey: `${m.id}:adset:${id}` });
  }

  if (c.maxima.mandate && !(await clampDailyBudgets(c, graph, campaignId))) {
    await c.setState("blocked", DAILY_MAX_TOO_SMALL_REASON, { role: "launch", kind: "blocked", evidence: { dailyMaxMinor: c.maxima.mandate.dailyMaxMinor } });
    return;
  }

  // Ads (PAUSED until everything exists).
  const published = await publishAds(c, graph, picks, adSets, campaignId);
  const rows = await d.store.publishRows(m.workspaceId, campaignId);
  const adIds = [...new Set(rows.filter((r) => r.status === "published" && r.metaAdId).map((r) => r.metaAdId!))];
  if (!adIds.length) throw new Error("no ads could be published");
  // Activation order: ads -> ad sets -> campaign (spend only starts when the campaign flips).
  for (const id of adIds) await setStatus(graph, id, "ACTIVE", d.signal);
  for (const id of new Set(adSets.values())) await setStatus(graph, id, "ACTIVE", d.signal);
  await setStatus(graph, campaignId, "ACTIVE", d.signal);
  await c.patch({ launchedAt: now, state: "live", stateReason: null });
  const n = new Set(rows.filter((r) => r.status === "published").map((r) => r.adId)).size;
  await c.act({ role: "launch", kind: "campaign_launched", summary: `Your campaign is live: ${n} ad${n === 1 ? "" : "s"} in ${adSets.size} ad set${adSets.size === 1 ? "" : "s"}, up to ${formatMoney(m.monthlyLimitMinor, m.currency)} this month.`, metaObjectId: campaignId, evidence: { ads: n, metaAds: adIds.length, adSets: adSets.size, newThisTick: published }, dedupeKey: `${m.id}:launched:${campaignId}` });
  await d.store.event(TEAM_EVENTS.launched, m.workspaceId, m.workspace.ownerId, { campaignId, ads: n, adSets: adSets.size, monthlyLimitMinor: m.monthlyLimitMinor });
}

/** Create one Meta ad per (ad, placement) into the matching ad set; records MetaPublish rows. Returns Komendly ads published. */
async function publishAds(c: Ctx, graph: GraphClient, ads: ReadyAd[], adSets: Map<PlacementGroup, string>, campaignId: string, activate = false): Promise<number> {
  const { m, d } = c;
  let n = 0;
  for (const ad of ads) {
    let ok = false;
    for (const { group, asset } of pickAssets(ad)) {
      const adSetId = adSets.get(group);
      if (!adSetId) continue;
      try {
        const media: UploadedMedia = await uploadViaGraph(graph, m.adAccountId, await d.store.media(ad, asset), d.signal);
        const r = await createLeadAd(graph, m.adAccountId, { name: `${ad.headline.slice(0, 60)} · ${asset.ratio}`, adSetId, pageId: m.pageId, formId: m.leadFormId!, headline: ad.headline, body: ad.body, cta: ad.cta, media }, d.signal);
        await d.store.recordPublish({ adId: ad.id, ratio: asset.ratio, metaAdId: r.adId, campaignId, adSetId, adAccountId: m.adAccountId, status: "published" });
        if (activate) await setStatus(graph, r.adId, "ACTIVE", d.signal);
        ok = true;
      } catch (e) {
        if (isMetaAuthError(e)) throw e;
        await d.store.recordPublish({ adId: ad.id, ratio: asset.ratio, metaAdId: null, campaignId, adSetId, adAccountId: m.adAccountId, status: "failed", error: errMsg(e).slice(0, 300) });
      }
    }
    if (ok) n++;
  }
  return n;
}

// ---------- live operations (R3, R4, R5) ----------

/** Fail closed: a running campaign whose spend/limit can't be verified is paused (it resumes by itself once verification works). */
async function holdClosed(c: Ctx, graph: GraphClient, state: MandateState, reason: string, evidence: Record<string, unknown>): Promise<void> {
  const { m, d } = c;
  if (m.state !== "live") return; // already stopped, blocked or waiting: nothing is spending because of us
  try {
    await setStatus(graph, m.campaignId!, "PAUSED", d.signal);
  } catch (e) {
    if (isMetaAuthError(e)) throw e;
    await c.act({ role: "launch", kind: "service_paused", outcome: "failed", metaObjectId: m.campaignId, evidence: { ...evidence, error: errMsg(e).slice(0, 200) },
      summary: `Couldn't confirm your spend with Meta, and then couldn't pause your campaign either (${errMsg(e).slice(0, 100)}). I'll try again in 15 minutes. Meta's spend cap still holds.`, dedupeKey: `${c.tickKey}:hold_failed` });
    throw e;
  }
  await c.setState(state, reason, { role: "launch", kind: "service_paused", metaObjectId: m.campaignId, evidence });
}

async function operate(c: Ctx, graph: GraphClient): Promise<void> {
  const { m, d, now } = c;
  const campaignId = m.campaignId!;
  let account: TeamAccount;
  let camp: Awaited<ReturnType<typeof readCampaign>>;
  try {
    account = await readAccount(graph, m.adAccountId, d.signal);
    c.account = account;
    const problem = currencyProblem(account.currency, m.currency);
    if (problem) { // can't convert Meta's amounts safely: pause and say so, change nothing else
      await holdClosed(c, graph, "blocked", problem, { accountCurrency: account.currency, mandateCurrency: m.currency });
      if (m.state !== "blocked") await c.setState("blocked", problem, { role: "launch", kind: "blocked", evidence: { accountCurrency: account.currency } });
      return;
    }
    camp = await readCampaign(graph, campaignId, d.signal, account.currency);
  } catch (e) {
    if (isMetaAuthError(e)) throw e;
    // Meta didn't answer (or sent something we can't use): the cap logic can't be verified.
    await holdClosed(c, graph, "paused", UNVERIFIED_REASON, { error: errMsg(e).slice(0, 200) }).catch((e2) => { if (isMetaAuthError(e2)) throw e2; });
    throw e;
  }

  // Month rollover / limit change: spend_cap = spend before this month + limit (R3.1).
  const month = monthKey(now, account.timezone);
  // Spend Meta didn't report is unknown, not zero: an empty/odd insights answer after we measured spend is a contradiction.
  const lastKnown = m.lastLifetimeSpendMinor ?? 0;
  const spendKnown = camp.spendKnown && !(camp.insightsEmpty && lastKnown > 0);
  const before = m.capMonth === month && m.spendBeforeMonthMinor !== null ? m.spendBeforeMonthMinor : camp.lifetimeSpendMinor;
  const mtd = Math.max(0, camp.lifetimeSpendMinor - before);
  c.komendly = { mtdMinor: mtd, known: spendKnown };

  // Owner paused/deleted it in Ads Manager: don't fight (§7). Only explicit resume/re-hire actions (never ZIP/email edits) unlock it.
  const ownerOff = camp.status === "DELETED" || camp.status === "ARCHIVED" || (camp.status === "PAUSED" && m.state === "live");
  if (ownerOff) {
    await c.setState("paused", OWNER_PAUSED_REASON, { role: "director", kind: "owner_paused", metaObjectId: campaignId, evidence: { metaStatus: camp.status } });
    return;
  }
  if (m.stateReason === OWNER_PAUSED_REASON && m.state === "paused") {
    const pausedAt = await d.store.lastActionAt(m.workspaceId, "owner_paused");
    const [resumedAt, rehiredAt] = pausedAt
      ? await Promise.all([
          d.store.lastActionAt(m.workspaceId, "owner_resumed"),
          d.store.lastActionAt(m.workspaceId, "authorized"),
        ])
      : [null, null];
    const ownerResumed = Boolean(
      pausedAt &&
      ((resumedAt && resumedAt > pausedAt) || (rehiredAt && rehiredAt > pausedAt)),
    );
    if (camp.status !== "ACTIVE" && !ownerResumed) return; // still the owner's call
  }

  if (!spendKnown) {
    // Never raise a cap or budget, never resume, on a spend number we don't have; a running campaign is paused until Meta answers.
    await holdClosed(c, graph, "paused", UNVERIFIED_REASON, { insightsEmpty: camp.insightsEmpty, lastKnownLifetimeMinor: lastKnown });
    return;
  }
  if (camp.lifetimeSpendMinor !== m.lastLifetimeSpendMinor) await c.patch({ lastLifetimeSpendMinor: camp.lifetimeSpendMinor });

  const cap = teamSpendCap(c, before);
  if (m.capMonth !== month || m.spendCapMinor !== cap) {
    await setSpendCap(graph, campaignId, cap, d.signal);
    const rollover = m.capMonth !== month;
    await c.patch({ capMonth: month, spendBeforeMonthMinor: before, spendCapMinor: cap });
    await c.act({ role: "launch", kind: "spend_cap_set", metaObjectId: campaignId, dedupeKey: `${m.id}:cap:${month}:${cap}`,
      summary: rollover ? `New month: Meta's spend cap now allows ${formatMoney(m.monthlyLimitMinor, m.currency)} for ${month}.` : `Your limit changed: Meta's spend cap now allows ${formatMoney(m.monthlyLimitMinor, m.currency)} this month.`,
      evidence: { spendBeforeMonthMinor: before, monthlyLimitMinor: m.monthlyLimitMinor, spendCapMinor: cap, month } });
    await syncDailyBudgets(c, graph, campaignId);
  }

  // Engine guard on month-to-date spend (R3.2).
  const guard = budgetGuard({ monthToDateMinor: mtd, monthlyLimitMinor: m.monthlyLimitMinor, currency: m.currency });
  if (guard.action === "cap") {
    if (m.state !== "capped") {
      await setStatus(graph, campaignId, "PAUSED", d.signal);
      await c.setState("capped", guard.reason, { role: "launch", kind: "capped", metaObjectId: campaignId, evidence: { monthToDateMinor: mtd, monthlyLimitMinor: m.monthlyLimitMinor, month } });
    }
    return;
  }

  // Captain hard daily maximum: budgets stay inside it every tick, and today's measured spend decides pause/resume.
  const max = c.maxima.mandate;
  if (max) {
    if (!(await clampDailyBudgets(c, graph, campaignId))) {
      await holdClosed(c, graph, "paused", DAILY_MAX_TOO_SMALL_REASON, { dailyMaxMinor: max.dailyMaxMinor });
      return;
    }
    if ((await dailyMaxMonitor(c, graph, account, camp, max)) === "stop") return;
  }

  if (m.state !== "live") {
    await setStatus(graph, campaignId, "ACTIVE", d.signal);
    const wasCapped = m.state === "capped";
    await c.setState("live", null);
    await c.act({ role: "launch", kind: wasCapped ? "uncapped" : "owner_resumed", metaObjectId: campaignId, dedupeKey: `${c.tickKey}:resume`,
      summary: wasCapped ? `Ads are running again: ${formatMoney(m.monthlyLimitMinor - mtd, m.currency)} of this month's budget is left.` : "Your ads are running again." , evidence: { monthToDateMinor: mtd, month } });
  }

  // Daily analyst pass (account time zone).
  const day = dayKey(now, account.timezone);
  if (m.lastAnalyzedOn !== day) {
    await analyze(c, graph, account, day);
    await c.patch({ lastAnalyzedOn: day });
  }
}

async function syncDailyBudgets(c: Ctx, graph: GraphClient, campaignId: string): Promise<void> {
  const { m, d } = c;
  const ours = (await listCampaignAdSets(graph, campaignId, d.signal)).filter((s) => Object.values(TEAM_ADSET_NAMES).includes(s.name));
  if (!ours.length) return;
  const budgets = adSetBudgets(c, ours.length);
  if (!budgets) return; // can't fit under the Captain maximum: clampDailyBudgets holds the campaign
  for (const [i, s] of ours.entries()) {
    if (s.dailyBudgetMinor === budgets[i]) continue;
    await setDailyBudget(graph, s.id, budgets[i]!, d.signal);
    await c.act({ role: "launch", kind: "budget_set", metaObjectId: s.id, dedupeKey: `${m.id}:budget:${s.id}:${budgets[i]}`,
      summary: `Daily budget for "${s.name}" set to ${formatMoney(budgets[i]!, m.currency)} to stay inside your monthly limit.`, evidence: { fromMinor: s.dailyBudgetMinor, toMinor: budgets[i]! } });
  }
}

/** Lower (never raise) our ad sets to their share of the Captain daily budget. False = the maximum can't fit them. */
async function clampDailyBudgets(c: Ctx, graph: GraphClient, campaignId: string): Promise<boolean> {
  const { m, d } = c;
  const ours = (await listCampaignAdSets(graph, campaignId, d.signal)).filter((s) => Object.values(TEAM_ADSET_NAMES).includes(s.name));
  if (!ours.length) return true;
  const budgets = adSetBudgets(c, ours.length);
  if (!budgets) return false;
  for (const [i, s] of ours.entries()) {
    const to = budgets[i]!;
    if (s.dailyBudgetMinor > 0 && s.dailyBudgetMinor <= to) continue; // an unreadable budget is unbounded, not free: set it
    await setDailyBudget(graph, s.id, to, d.signal);
    await c.act({ role: "launch", kind: "budget_set", metaObjectId: s.id, dedupeKey: `${m.id}:budget:${s.id}:${to}`,
      summary: `Daily budget for "${s.name}" set to ${formatMoney(to, m.currency)} to stay inside your hard daily maximum.`,
      evidence: { fromMinor: s.dailyBudgetMinor, toMinor: to, dailyMaxMinor: c.maxima.mandate?.dailyMaxMinor ?? null } });
  }
  return true;
}

/** Account day (YYYY-MM-DD) of the team's newest pause of this campaign, or null when none is on record. */
async function lastPauseDay(d: TeamDeps, workspaceId: string, campaignId: string, timezone: string): Promise<string | null> {
  const at = (await Promise.all((["capped", "service_paused"] as const).map((k) => d.store.lastActionAt(workspaceId, k, campaignId))))
    .reduce<Date | null>((x, y) => (y && (!x || y > x) ? y : x), null);
  return at ? dayKey(at, timezone) : null;
}

/**
 * Today's MEASURED spend (account time zone) against the Captain hard daily maximum.
 *  - at or over the max: confirmed pause, one MarketingAction + owner notice (stable reason), resume the next account day at the earliest;
 *  - unknown (Meta failed or answered nothing usable): never read as zero. A failed read pauses a running campaign (holdClosed);
 *    no row yet today leaves a running campaign as it is (its daily budget already keeps Meta's worst case under the max) and
 *    never resumes a paused one, unless the team paused it on an earlier day and Meta confirms it is still paused.
 * "stop" = don't resume or change anything else this tick.
 */
async function dailyMaxMonitor(c: Ctx, graph: GraphClient, account: TeamAccount, camp: { status: string }, max: CaptainDailyMax): Promise<"stop" | "continue"> {
  const { m, d, now } = c;
  const campaignId = m.campaignId!;
  const tz = account.timezone;
  const today = dayKey(now, tz);
  const reason = dailyMaxReachedReason(max.dailyMaxMinor, m.currency);
  if (m.state === "paused" && m.stateReason === reason) {
    const on = await lastPauseDay(d, m.workspaceId, campaignId, tz);
    if (!on || on >= today) return "stop"; // paused at the max today (or we can't tell when): not before tomorrow
  }
  let spent: number | null = null;
  let failed = false;
  try {
    const ins = await fetchAccountInsights(graph, m.adAccountId, { since: today, until: today, level: "campaign", daily: true, campaignIds: [campaignId], currency: account.currency }, d.signal);
    const rows = ins.rows.filter((r) => r.id === campaignId && r.day === today);
    if (rows.length) spent = rows.reduce((t, r) => t + r.spendMinor, 0);
  } catch (e) {
    if (isMetaAuthError(e)) throw e;
    failed = true;
  }
  const ours = m.state !== "live" && m.stateReason !== OWNER_PAUSED_REASON;
  if (spent === null && !failed && ours && camp.status === "PAUSED") {
    // Paused by the team on an earlier account day and still paused on Meta: it can't have spent today.
    const on = await lastPauseDay(d, m.workspaceId, campaignId, tz);
    if (on && on < today) spent = 0;
  }
  if (spent !== null && spent >= max.dailyMaxMinor) {
    if (camp.status !== "PAUSED") {
      try {
        await setStatus(graph, campaignId, "PAUSED", d.signal);
        if ((await readCampaignInfo(graph, campaignId, d.signal)).status !== "PAUSED") throw new Error("Meta has not confirmed the pause.");
      } catch (e) {
        if (isMetaAuthError(e)) throw e;
        await c.act({ role: "launch", kind: "service_paused", outcome: "failed", metaObjectId: campaignId, evidence: { todaySpendMinor: spent, dailyMaxMinor: max.dailyMaxMinor, error: errMsg(e).slice(0, 200) },
          summary: `Today's spend reached your hard daily maximum, but Meta didn't confirm the pause (${errMsg(e).slice(0, 100)}). I'll try again in 15 minutes.`, dedupeKey: `${c.tickKey}:daily_max_failed` });
        throw e;
      }
    }
    await c.setState("paused", reason, { role: "launch", kind: "capped", metaObjectId: campaignId,
      evidence: { todaySpendMinor: spent, dailyMaxMinor: max.dailyMaxMinor, day: today, timezone: tz, evidence: "measured", proposalId: max.proposalId } });
    return "stop";
  }
  if (spent === null) {
    if (failed) {
      await holdClosed(c, graph, "paused", UNVERIFIED_REASON, { dailyMaxMinor: max.dailyMaxMinor, day: today, todaySpend: "unknown" });
      return "stop";
    }
    return m.state === "live" ? "continue" : "stop";
  }
  return "continue";
}

async function analyze(c: Ctx, graph: GraphClient, account: TeamAccount, day: string): Promise<void> {
  const { m, d, now } = c;
  const campaignId = m.campaignId!;
  const rows = (await d.store.publishRows(m.workspaceId, campaignId)).filter((r) => r.status === "published" && r.metaAdId);
  if (!rows.length) return;
  const since = dayKey(new Date(now.getTime() - 13 * 86_400_000), account.timezone);
  const insights = await fetchDailyAdInsights(graph, m.adAccountId, campaignId, since, day, d.signal, account.currency);
  const statuses = new Map((await fetchAdStatuses(graph, rows.map((r) => r.metaAdId!), d.signal)).map((s) => [s.id, s]));
  const adOf = new Map(rows.map((r) => [r.metaAdId!, r]));
  const ourInsights = insights.filter((r) => adOf.has(r.metaAdId));
  await d.store.upsertPerf(m.workspaceId, ourInsights.map((r) => ({ ...r, adId: adOf.get(r.metaAdId)!.adId, status: statuses.get(r.metaAdId)?.effectiveStatus ?? null })));

  // Rejected by Meta review: record (the add step below replaces it).
  for (const r of rows) {
    const s = statuses.get(r.metaAdId!);
    if (s?.rejected) await c.act({ role: "analyst", kind: "ad_rejected", metaObjectId: r.metaAdId, dedupeKey: `${m.id}:rejected:${r.metaAdId}`,
      summary: `Meta didn't approve "${r.headline}"${s.reviewFeedback ? `: ${s.reviewFeedback}` : ""}. The team replaces it with another ad.`, evidence: { effectiveStatus: s.effectiveStatus } });
  }

  // Aggregate per Komendly ad (one ad = up to 2 Meta ads: feed + stories).
  const groups = new Map<string, { stats: AdStats; metaIds: string[] }>();
  for (const r of rows) {
    const g = groups.get(r.adId) ?? { stats: { metaAdId: r.metaAdId!, adId: r.adId, label: r.headline, launchedAt: r.createdAt, active: false, spendMinor: 0, impressions: 0, clicks: 0, leads: 0 }, metaIds: [] };
    g.metaIds.push(r.metaAdId!);
    if (statuses.get(r.metaAdId!)?.active) g.stats.active = true;
    if (r.createdAt < g.stats.launchedAt) g.stats.launchedAt = r.createdAt;
    groups.set(r.adId, g);
  }
  const groupOfMeta = new Map<string, string>();
  for (const [k, g] of groups) for (const id of g.metaIds) groupOfMeta.set(id, k);
  for (const r of ourInsights) {
    const g = groups.get(groupOfMeta.get(r.metaAdId)!)!;
    g.stats.spendMinor += r.spendMinor; g.stats.impressions += r.impressions; g.stats.clicks += r.clicks; g.stats.leads += r.leads;
  }
  const stats = [...groups.values()].map((g) => g.stats);
  const used = [...groups.keys()];
  const fresh = (await d.store.readyAds(m.workspaceId, used, TARGET_ACTIVE_ADS)).filter((a) => pickAssets(a).length > 0);
  const total = stats.reduce((t, s) => ({ spendMinor: t.spendMinor + s.spendMinor, impressions: t.impressions + s.impressions, leads: t.leads + s.leads }), { spendMinor: 0, impressions: 0, leads: 0 });
  await c.act({ role: "analyst", kind: "metrics_read", dedupeKey: `${m.id}:metrics:${day}`,
    summary: `Read the last 14 days from Meta: ${formatMoney(total.spendMinor, m.currency)} spent, ${total.leads} lead${total.leads === 1 ? "" : "s"} reported by Meta.`,
    evidence: { since, until: day, ...total, ads: stats.length, active: stats.filter((s) => s.active).length } });

  const decisions = decideOptimizations(stats, { now, dailyBudgetMinor: teamDailyTotal(c), currency: m.currency, freshAvailable: fresh.length });
  for (const dec of decisions) {
    if (dec.kind === "pause") {
      const g = groups.get(dec.adId ?? "");
      if (!g) continue; // only ads Komendly published in this campaign
      for (const id of g.metaIds) {
        if (!statuses.get(id)?.active) continue;
        await setStatus(graph, id, "PAUSED", d.signal);
      }
      await c.act({ role: "analyst", kind: "ad_paused", metaObjectId: g.metaIds[0], dedupeKey: `${m.id}:pause:${g.metaIds.join(",")}`, summary: `Paused "${dec.label}". ${dec.reason}`, evidence: { ...dec.evidence, windowDays: 14, since, until: day } });
    } else if (dec.kind === "add") {
      const adSets = new Map<PlacementGroup, string>();
      for (const s of await listCampaignAdSets(graph, campaignId, d.signal)) {
        if (s.name === TEAM_ADSET_NAMES.feed) adSets.set("feed", s.id);
        if (s.name === TEAM_ADSET_NAMES.stories_reels) adSets.set("stories_reels", s.id);
      }
      const n = await publishAds(c, graph, fresh.slice(0, dec.count), adSets, campaignId, true);
      if (n) await c.act({ role: "creative", kind: "ads_added", dedupeKey: `${m.id}:add:${day}`, summary: `Added ${n} fresh ad${n === 1 ? "" : "s"} to your campaign.`, evidence: { requested: dec.count, added: n } });
    }
  }
}

// ---------- team_pause job (owner button, disconnect, refund) ----------

export async function teamPause(d: TeamDeps, workspaceId: string, reason: string | null, jobId: string): Promise<{ paused: boolean; error?: string }> {
  const m = await d.store.mandate(workspaceId);
  if (!m) return { paused: false, error: "no mandate" };
  const now = d.now?.() ?? new Date();
  const c = new Ctx(d, m, now);
  const code = reason?.trim() || "owner_paused";
  const why = PAUSE_REASONS[code] ?? code;
  let paused = false;
  let error: string | undefined;
  let graphFailed = false; // Meta answered with a (non-auth) failure: the pause is NOT done, so the state must not claim it
  const dels = (await d.store.delegations?.(workspaceId).catch(() => [])) ?? [];
  if ((m.campaignId && m.launchedAt) || dels.length) {
    try {
      const token = await d.store.token(workspaceId, now);
      if (token) {
        const graph = graphFor(d, token.accessToken);
        if (m.campaignId && m.launchedAt) {
          try {
            await setStatus(graph, m.campaignId, "PAUSED", d.signal);
            paused = true;
          } catch (e) {
            if (!isMetaAuthError(e)) graphFailed = true;
            error = errMsg(e);
          }
        }
        if (dels.length) {
          try {
            await stopDelegations(delegationEnv(c, graph), dels, code);
          } catch (e) {
            if (!isMetaAuthError(e)) graphFailed = true;
            error ??= errMsg(e);
          }
        }
      } else error = "Meta not connected";
    } catch (e) {
      error = errMsg(e);
    }
  }
  if (graphFailed) {
    // Fail closed: leave the state alone so the next tick's stop verdict retries the pause (it only skips when the state already matches).
  } else if (!error || !isMetaAuthError(error)) {
    await c.patch({ state: "paused", stateReason: why });
  } else {
    await c.patch({ state: "needs_reconnect", stateReason: (await reconnectReason(d, workspaceId)).reason });
  }
  await c.act({ role: "launch", kind: "service_paused", outcome: error ? "failed" : "done", summary: error ? `Tried to pause your campaign but Meta answered: ${error.slice(0, 120)}. I'll keep trying. Meta's spend cap still holds.` : m.campaignId ? `Paused your campaign. ${why}` : why, metaObjectId: m.campaignId, dedupeKey: `team_pause:${jobId}` });
  await d.store.event(TEAM_EVENTS.paused, workspaceId, null, { campaignId: m.campaignId, reason: code, jobId, paused });
  if (code !== "owner_paused") await notifyOwner(d, m, error && isMetaAuthError(error) ? "needs_reconnect" : "paused", error ? `${why} Meta didn't confirm the pause (${error.slice(0, 120)}); the campaign's spend cap still holds.` : why);
  return { paused, ...(error ? { error } : {}) };
}

export async function handleTeamPause(ctx: JobContext, deps: Partial<TeamDeps> = {}): Promise<unknown> {
  const p = ctx.job.payload as { workspaceId?: unknown; reason?: unknown };
  const workspaceId = typeof p.workspaceId === "string" ? p.workspaceId : ctx.job.workspaceId;
  if (!workspaceId) throw new PermanentJobError("team_pause needs workspaceId");
  const store = deps.store ?? prismaTeamStore(ctx.db, ctx.storage);
  return teamPause({ notify: defaultTeamNotify(), ...deps, db: ctx.db, store, now: ctx.now, signal: ctx.signal }, workspaceId, typeof p.reason === "string" ? p.reason : null, ctx.job.id);
}

// ---------- loop ----------

export function startTeamOpsLoop(d: { db: Db; storage: Storage; fetch?: FetchLike; notify?: TeamNotify }, everyMs = 15 * 60_000): () => void {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    teamOpsTick({ db: d.db, store: prismaTeamStore(d.db, d.storage), fetch: d.fetch, notify: d.notify ?? defaultTeamNotify() })
      .then((r) => r.enabled && (r.actions || r.errors) && log("info", "team ops tick", { ...r }))
      .catch((e) => log("warn", "team ops tick failed", { error: errMsg(e) }))
      .finally(() => { running = false; });
  };
  const first = setTimeout(tick, 90_000);
  const t = setInterval(tick, everyMs);
  return () => { clearTimeout(first); clearInterval(t); };
}

// ---------- Prisma store ----------

const isQcPass = (r: unknown) => !!r && typeof r === "object" && (r as { pass?: unknown }).pass === true;
const PUBLISHABLE = new Set(["4:5", "1:1", "9:16"]);

export function prismaTeamStore(db: Db, storage: Storage): TeamStore {
  const mandateSelect = { workspace: { select: { ownerId: true, adsPlan: true, subscriptionStatus: true, suspendedAt: true, parentWorkspaceId: true } } } as const;
  return {
    async killSwitch() {
      return Boolean((await db.adsFeatureFlag.findUnique({ where: { key: TEAM_KILL_FLAG } }))?.enabled);
    },
    async mandates() {
      return withHomes(db, await db.marketingMandate.findMany({ include: mandateSelect, orderBy: { lastCheckedAt: { sort: "asc", nulls: "first" } }, take: 200 }));
    },
    async mandate(workspaceId) {
      const m = await db.marketingMandate.findUnique({ where: { workspaceId }, include: mandateSelect });
      return m ? (await withHomes(db, [m]))[0]! : null;
    },
    async stopRequested(del) {
      return !!(await db.marketingAction.findFirst({ where: { workspaceId: del.workspaceId, metaObjectId: del.metaCampaignId, kind: "delegation_pause_requested", dedupeKey: delegatedStopKey(del) }, select: { id: true } }));
    },
    async delegations(workspaceId) {
      return db.marketingDelegation.findMany({ where: { workspaceId, status: { in: ["active", "revoking"] } }, orderBy: { consentedAt: "asc" }, take: 50 });
    },
    async updateDelegation(id, patch) {
      await db.marketingDelegation.update({ where: { id }, data: patch });
    },
    async viaPartner(workspaceId) {
      return !!(await db.metaConnection.findUnique({ where: { workspaceId }, select: { viaPartner: true } }))?.viaPartner;
    },
    async token(workspaceId, now) {
      try {
        return await workspaceToken(db, workspaceId, now.getTime());
      } catch (e) {
        if (e instanceof Error && e.message === "Meta account is not connected") return null;
        throw e;
      }
    },
    async brand(workspaceId) {
      // The owner's OWN business (captain/own-business.ts), never just the newest scan: the workspace may hold prospects' sites.
      const own = await ownBusiness(db, workspaceId);
      const run = await db.adRun.findFirst({ where: { workspaceId, ...ownRunWhere(own), brandProfileId: { not: null } } as Prisma.AdRunWhereInput, orderBy: { createdAt: "desc" }, select: { url: true, extraction: true, brandProfile: true } });
      const bp = run?.brandProfile;
      const ex = (run?.extraction ?? {}) as Record<string, unknown>;
      const s = (v: unknown) => (typeof v === "string" ? v : "");
      const industry = classifyIndustry({ brandName: s(ex.brandName) || bp?.name, mainOffer: s(ex.mainOffer) || bp?.mainOffer, audience: s(ex.audience) || bp?.audience, facts: ex.facts ?? bp?.facts, pains: ex.pains ?? bp?.pains, url: bp?.domain || run?.url });
      const screenText = [s(ex.industry), s(ex.brandName) || bp?.name, s(ex.mainOffer) || bp?.mainOffer, s(ex.description), bp?.audience].filter(Boolean).join(" · ");
      return { name: (s(ex.brandName) || bp?.name) ?? null, website: bp?.landingPage || bp?.url || run?.url || (own ? `https://${own.domain}` : null), niche: industry?.slug ?? null, screenText };
    },
    async readyAds(workspaceId, exclude, limit) {
      if (limit <= 0) return [];
      const ads = await db.ad.findMany({
        where: { workspaceId, status: "ready", id: { notIn: exclude }, run: { kind: { not: "gift" } } },
        include: { assets: true }, orderBy: [{ run: { createdAt: "desc" } }, { index: "asc" }], take: 60,
      });
      return ads.filter((a) => isQcPass(a.qcReport) && a.assets.some((x) => PUBLISHABLE.has(x.ratio))).slice(0, limit).map((a) => ({
        id: a.id, headline: a.headline, body: a.body, cta: a.cta,
        assets: a.assets.filter((x) => PUBLISHABLE.has(x.ratio)).map((x) => ({ ratio: x.ratio, storageKey: x.storageKey, mime: x.mime })),
      }));
    },
    async media(ad, asset) {
      const filename = `komendly-${ad.id}-${asset.ratio.replace(":", "x")}`;
      if (asset.mime.startsWith("video/")) {
        const poster = (await db.adAsset.findFirst({ where: { adId: ad.id, ratio: "poster" } }))?.storageKey;
        return { kind: "video", filename, fileUrl: await storage.presignGet(asset.storageKey, VIDEO_URL_TTL_SECONDS), thumbnailUrl: await storage.presignGet(poster ?? asset.storageKey, VIDEO_URL_TTL_SECONDS) };
      }
      return { kind: "image", filename, mime: asset.mime, bytes: new Uint8Array(await storage.get(asset.storageKey)) };
    },
    async updateMandate(id, patch) {
      await db.marketingMandate.update({ where: { id }, data: patch });
    },
    async action(a) {
      try {
        await db.marketingAction.create({ data: { workspaceId: a.workspaceId, role: a.role, kind: a.kind, summary: a.summary, outcome: a.outcome ?? "done", evidence: (a.evidence ?? undefined) as object | undefined, metaObjectId: a.metaObjectId ?? null, dedupeKey: a.dedupeKey } });
        return true;
      } catch (e) {
        if ((e as { code?: string }).code === "P2002") return false;
        throw e;
      }
    },
    async captainMaxRecords(workspaceId) {
      const rows = await db.adsEvent.findMany({ where: { workspaceId, name: CAPTAIN_DAILY_MAX_EVENT }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 200, select: { props: true } });
      return rows.map((r) => r.props);
    },
    async lastActionAt(workspaceId, kind, metaObjectId) {
      return (await db.marketingAction.findFirst({ where: { workspaceId, kind, ...(metaObjectId ? { metaObjectId } : {}) }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }))?.createdAt ?? null;
    },
    async event(name, workspaceId, userId, props) {
      await db.adsEvent.create({ data: { name, workspaceId, userId, props: props as object } }).catch(() => undefined);
    },
    async publishRows(workspaceId, campaignId) {
      const rows = await db.metaPublish.findMany({ where: { campaignId, ad: { workspaceId } }, select: { adId: true, ratio: true, metaAdId: true, adSetId: true, status: true, createdAt: true, ad: { select: { headline: true } } } });
      return rows.map((r) => ({ adId: r.adId, ratio: r.ratio, metaAdId: r.metaAdId, adSetId: r.adSetId, status: r.status, createdAt: r.createdAt, headline: r.ad.headline || "Untitled ad" }));
    },
    async recordPublish(r) {
      await db.metaPublish.create({ data: { adId: r.adId, ratio: r.ratio, metaAdId: r.metaAdId, campaignId: r.campaignId, adSetId: r.adSetId, adAccountId: r.adAccountId, status: r.status, error: r.error ?? null } });
    },
    async upsertPerf(workspaceId, rows) {
      if (!rows.length) return;
      await Promise.all(
        rows.map((r) => {
          const data = { workspaceId, adId: r.adId, spendMinor: r.spendMinor, impressions: r.impressions, clicks: r.clicks, leads: r.leads, status: r.status };
          return db.adPerformanceDay.upsert({ where: { metaAdId_day: { metaAdId: r.metaAdId, day: r.day } }, create: { ...data, metaAdId: r.metaAdId, day: r.day }, update: data });
        }),
      );
    },
    async requestDrop(m, now) {
      const r = await startWeeklyRun(db, { id: m.workspaceId, ownerId: m.workspace.ownerId }, isoWeekKey(now), now);
      return r.created;
    },
  };
}
