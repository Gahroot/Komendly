// Captain Ozzy, web side: owner-only reads (state, proposal), owner-only decisions on Captain's proposals, memory edits.
// Next/Prisma glue; the shared contract is ./contracts.ts (the engine Captain turn WRITES proposals, memory, objective).
//
// Hard rules (each covered by src/lib/captain/__tests__/server.test.ts):
//  - Only the workspace OWNER signed in by cookie decides. Bearer (kmd_ CLI / MCP) requests and connected assistants are refused.
//  - A decision is claimed once (MarketingAction.dedupeKey unique): a double click can never execute twice.
//  - Approve re-validates everything fresh (plan, Meta connection, ad account, currency, limits, hardDailyPlan, the campaign on
//    Meta), then executes ONLY through existing machinery: authorizeTeam (mandate), createDelegation (delegation), the delegated
//    stop request (pause), and CAPTAIN_DAILY_MAX_EVENT records the engine applies. A campaign that isn't delegated is never touched.
//  - Purchase launches fail closed (Komendly's own account: src/lib/exec/komendly-self.ts; EXEC_AUTHORITY.metaSpendCents is 0).
import { Prisma, type AdsWorkspace, type GoogleAdsConnection, type GooglePublish, type PrismaClient, type User } from "@prisma/client";
import type { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getCookieUser } from "@/lib/auth";
import { currentAgent } from "@/lib/agent-keys/context";
import { AdsHttpError, getOrCreateWorkspace } from "@/lib/ads/workspace";
import { canSelfManage, isUnlimitedPlan } from "@/lib/ads/billing-config";
import { loadMetaToken } from "@/lib/ads/meta/connection";
import { graphVersion } from "@/lib/ads/meta/config";
import { GraphClient, listPixels, readAccount, readCampaignInfo, setCampaignDailyBudget, setDailyBudget, setStatus, type MetaCampaignSummary } from "@/lib/ads/meta/core/team-graph";
import { actId, campaignPayload } from "@/lib/ads/meta/core/mapping";
import { metaAccess, metaActivateFlagKeys, type MetaAccess } from "@/lib/ads/meta/access";
import { enqueueMetaPublish } from "@/lib/ads/meta/publish-request";
import { checkWorkspaceAssets } from "@/lib/ads/meta/setup-server";
import { ensureLimitForPublish } from "@/lib/ads/running/server";
import { loadLimit } from "@/lib/ads/running/db";
import { readCampaignTree, readObject, type CampaignTree, type LiveLevel } from "@/lib/ads/meta/core/live";
import { planTurnOn, turnOnFingerprint, type TurnOnCampaignPlan } from "@/lib/ads/team/turn-on";
import { CAPTAIN_MONITOR_TERMS } from "@/lib/ads/team/captain-max";
import { supportsTwoDecimals, TEAM_KILL_FLAG, TEAM_SYSTEM_KEY } from "@/lib/ads/team/contracts";
import { systemFlagKey } from "@/lib/growth/systems";
import { startRun } from "@/lib/ads/run-start";
import { RunSeedSchema } from "@/lib/ads/coach/contracts";
import type { RequestFingerprint } from "@/lib/ads/abuse";
import { authorizeTeam, type TeamAccess } from "@/lib/ads/team/server";
import { createDelegation } from "@/lib/ads/team/delegation-server";
import { delegatedStopKey, stripAct } from "@/lib/ads/team/delegation";
import { adAccountNameFromText } from "@/lib/ads/team/rules";
import { formatMoney, MAX_MONTHLY_LIMIT_MINOR, MIN_MONTHLY_LIMIT_MINOR, TEAM_EVENTS, TEAM_TERMS_VERSION } from "@/lib/ads/team/contracts";
import { CAPTAIN_DAILY_MAX_EVENT, captainDailyMaxSchema, foldCaptainMaxima, type CaptainDailyMax } from "@/lib/ads/team/captain-max";
import { checkSelfAdChange, effectiveSelfAdCap, foldSelfMandate, SELF_AD_ACCOUNT, SELF_MANDATE_EVENT } from "@/lib/exec/komendly-self";
import { googleAccess } from "@/lib/ads/google/access";
import { enqueueGoogleActivate } from "@/lib/ads/google/activate-request";
import { authFor, readinessFor } from "@/lib/ads/google/connection";
import { readGoogleLive, type GoogleLive } from "@/lib/ads/google/core/live";
import { googleAdsClient } from "@/lib/ads/google/core/ops";
import type { Readiness } from "@/lib/ads/google/core/types";
import { enqueueGooglePublish, GooglePublishSchema } from "@/lib/ads/google/publish-request";
import {
  CAPTAIN_GOOGLE_FLAG, CAPTAIN_GOOGLE_MAX_EVENT, captainGoogleMaxSchema, combinedLimitProblem, GOOGLE_DAILY_FLEX, googleBudgetPlan, googleCommitted, googleCreateArgsSchema, googleStateArgsSchema,
} from "./google-plan";
import { STUDIO_TURN_JOB_TYPE } from "@/lib/studio/contracts";
import {
  CAPTAIN_ADMINS_FLAG, captainOnFor, CAPTAIN_ACTIONS_FLAG, CAPTAIN_DECISION_EVENT, CAPTAIN_FLAG, CAPTAIN_FOLLOWUP_EVENT, CAPTAIN_LIMITS_EVENT, CAPTAIN_MEMORY_EVENT,
  CAPTAIN_OBJECTIVE_EVENT, CAPTAIN_PROPOSAL_EVENT, adsPackArgsSchema, adsPackCredits, APP_PAGES, META_DAILY_FLEX, CAPTAIN_PROPOSAL_TTL_HOURS, CAPTAIN_TOOLS, captainDecisionSchema, captainObjectiveSchema,
  captainProposalSchema, captainSalesFlagKeys, foldMemory, hardDailyPlan, pickSalesPixel, salesLaunchPlan, type SalesPixel, memoryEditInput, ownerLimitsSchema, proposalDecisionInput, proposalStatus,
  type CaptainDecision, type CaptainFollowup, type CaptainMemoryFact, type CaptainProposal, type CaptainProposalView, type CaptainStateView,
  type OwnerLimits, type ProposalDecisionResult, type ProposalStatus,
} from "./contracts";

type Db = PrismaClient;
const json = (v: unknown) => v as Prisma.InputJsonValue;
export interface CaptainDeps {
  db: Db;
  now: () => Date;
  /** AdsFeatureFlag enabled? Missing = off. */
  flag: (key: string) => Promise<boolean>;
  /** Read one campaign from Meta (network). */
  campaign: (workspaceId: string, campaignId: string) => Promise<MetaCampaignSummary>;
  /** The ad account's billing currency, read from Meta now (network). */
  accountCurrency: (workspaceId: string, adAccountId: string) => Promise<string>;
  authorize: typeof authorizeTeam;
  delegate: typeof createDelegation;
  // ---- sales (purchases) launches, flag sys_ozzy_captain_sales ----
  /** The publish path's gate (src/lib/ads/meta/access.ts): meta_publish flag + paid plan. */
  metaAccess: (ws: AdsWorkspace) => Promise<MetaAccess>;
  /** The publish path's account/Page check: never Komendly's own account, ad account ready to run ads. Throws AdsHttpError. */
  checkAssets: (workspaceId: string, selection: { adAccountId: string; pageId: string }) => Promise<void>;
  /** The ad account's Meta pixels (network, read-only). */
  pixels: (workspaceId: string, adAccountId: string) => Promise<SalesPixel[]>;
  /** Create an empty PAUSED OUTCOME_SALES campaign with a lifetime spending limit (network). Returns its id. */
  createSalesCampaign: (workspaceId: string, adAccountId: string, o: { name: string; spendCapMinor: number }) => Promise<string>;
  /** Record a monthly limit for the publish path's monthly-limit monitor when the workspace has none yet (never raises one). */
  ensureLimit: (a: { workspaceId: string; userId: string }, o: { adAccountId: string; monthlyLimitMinor: number }) => Promise<void>;
  publish: typeof enqueueMetaPublish;
  // ---- owner actions: pause / turn on / credit ad packs ----
  /** Graph client on the owner's Meta token (writes for pause / turn on). */
  graph: (workspaceId: string) => Promise<GraphClient>;
  startRun: typeof startRun;
  // ---- Google Ads (flag sys_ozzy_captain_google) ----
  /** The Google dialog's own gate: google_publish flag + paid plan. */
  googleAccess: (ws: AdsWorkspace) => Promise<"ok" | "not_paid" | "flag_off">;
  googleReady: (conn: GoogleAdsConnection) => Promise<Readiness>;
  /** One campaign as Google shows it now (network). Null = it no longer exists. */
  googleLive: (conn: GoogleAdsConnection, campaignResource: string) => Promise<GoogleLive | null>;
  googlePublish: typeof enqueueGooglePublish;
  googleActivate: typeof enqueueGoogleActivate;
  /** The approving request's fingerprint (rate / abuse checks in startRun). */
  fp: RequestFingerprint;
}
const metaGraph = async (workspaceId: string) => new GraphClient({ accessToken: (await loadMetaToken(workspaceId)).accessToken, version: graphVersion() });
const defaults = (): CaptainDeps => ({
  db: prisma,
  now: () => new Date(),
  flag: async (key) => Boolean((await prisma.adsFeatureFlag.findUnique({ where: { key } }))?.enabled),
  campaign: async (workspaceId, id) => {
    const token = await loadMetaToken(workspaceId);
    return readCampaignInfo(new GraphClient({ accessToken: token.accessToken, version: graphVersion() }), id);
  },
  accountCurrency: async (workspaceId, adAccountId) => {
    const token = await loadMetaToken(workspaceId);
    return (await readAccount(new GraphClient({ accessToken: token.accessToken, version: graphVersion() }), adAccountId)).currency;
  },
  authorize: authorizeTeam,
  delegate: createDelegation,
  metaAccess,
  checkAssets: checkWorkspaceAssets,
  pixels: async (workspaceId, adAccountId) => listPixels(await metaGraph(workspaceId), adAccountId),
  createSalesCampaign: async (workspaceId, adAccountId, o) =>
    (await (await metaGraph(workspaceId)).request<{ id: string }>("POST", `${actId(adAccountId)}/campaigns`, campaignPayload({ name: o.name, objective: "OUTCOME_SALES", spendCapMinor: o.spendCapMinor }))).id,
  ensureLimit: async (a, o) => {
    if (await loadLimit(a.workspaceId)) return;
    await ensureLimitForPublish(a, { adAccountId: o.adAccountId, monthlyLimit: o.monthlyLimitMinor });
  },
  publish: enqueueMetaPublish,
  graph: metaGraph,
  startRun,
  googleAccess,
  googleReady: (conn) => readinessFor(conn, { fresh: true }),
  googleLive: async (conn, resource) => {
    const auth = authFor(conn);
    const client = googleAdsClient(auth, auth.kind === "manager" ? undefined : conn.loginCustomerId ?? null);
    return (await readGoogleLive(client, conn.customerId!, [resource])).get(resource) ?? null;
  },
  googlePublish: enqueueGooglePublish,
  googleActivate: enqueueGoogleActivate,
  fp: { ip: null, deviceId: null, userAgent: null },
});

const REFUSED = "Only you can do this, signed in on komendly.com. Assistants and API keys can't.";

/** A Bearer request (kmd_ API key, MCP token) or a connected assistant: never allowed to act for the owner here.
 * `authorization` = the request's Authorization header when the caller has the request (else read through next/headers). */
async function isAgentRequest(authorization?: string | null): Promise<boolean> {
  if (currentAgent()) return true;
  if (authorization === undefined) {
    const { headers } = await import("next/headers");
    authorization = (await headers()).get("authorization");
  }
  return /^bearer\s/i.test(authorization ?? "");
}

/** Cookie user who OWNS their workspace, not suspended. Bearer/MCP requests are refused (403). */
export async function requireCaptainOwner(): Promise<TeamAccess> {
  if (await isAgentRequest()) throw new AdsHttpError(403, "api_key_refused", REFUSED);
  const user = await getCookieUser();
  if (!user) throw new AdsHttpError(401, "unauthenticated", "Please sign in to continue.");
  const workspace = await getOrCreateWorkspace(user);
  if (workspace.ownerId !== user.id) throw new AdsHttpError(403, "owner_only", "Only the account owner can do this.");
  if (workspace.suspendedAt) throw new AdsHttpError(403, "suspended", "This workspace is suspended.");
  return { user, workspace, role: "owner" };
}

/** Captain on for this user: CAPTAIN_FLAG (everyone) or CAPTAIN_ADMINS_FLAG for platform admins (canary). Unreadable = off. */
export async function captainOnForUser(user: Pick<User, "id"> & { isAdmin?: boolean }, flag: CaptainDeps["flag"] = defaults().flag): Promise<boolean> {
  const read = (k: string) => flag(k).catch((e) => { console.error("[captain] flag read failed", e); return false; });
  if (user.isAdmin === true) {
    const [all, admins] = await Promise.all([read(CAPTAIN_FLAG), read(CAPTAIN_ADMINS_FLAG)]);
    return captainOnFor({ all, admins }, true);
  }
  return captainOnFor({ all: await read(CAPTAIN_FLAG), admins: false }, false);
}

/**
 * A chat that already has video work (a Studio video turn answered in it) stays on the video path, so revisions like
 * "make it faster" go straight to the video director as before. Captain answers new chats and ad conversations.
 */
export async function isVideoChat(sessionId: string, db: Db = prisma): Promise<boolean> {
  const jobIds = (await db.studioMessage.findMany({ where: { sessionId, role: "assistant", jobId: { not: null } }, select: { jobId: true }, take: 200 }))
    .flatMap((m) => (m.jobId ? [m.jobId] : []));
  if (!jobIds.length) return false;
  return Boolean(await db.adJob.findFirst({ where: { id: { in: jobIds }, type: STUDIO_TURN_JOB_TYPE }, select: { id: true } }));
}

/**
 * Messages route: does this chat message go to Captain? Captain is on for this user, the sender is the workspace owner signed in
 * by cookie (not a Bearer/MCP request), the message is plain text (no uploads, not a retry), and the chat isn't a video chat.
 */
export async function routesToCaptain(
  o: { user: Pick<User, "id"> & { isAdmin?: boolean }; workspace: Pick<AdsWorkspace, "ownerId">; hasText: boolean; uploads: number; retry: boolean; authorization?: string | null; sessionId?: string },
  d: Partial<Pick<CaptainDeps, "flag">> & { videoChat?: (sessionId: string) => Promise<boolean> } = {},
): Promise<boolean> {
  if (!o.hasText || o.uploads > 0 || o.retry || o.workspace.ownerId !== o.user.id) return false;
  // Flag first: off (or unreadable) = the old Studio path, untouched (no header or cookie reads).
  if (!(await captainOnForUser(o.user, d.flag ?? defaults().flag))) return false;
  if (await isAgentRequest(o.authorization)) return false;
  if ((await getCookieUser())?.id !== o.user.id) return false;
  if (o.sessionId && (await (d.videoChat ?? ((id: string) => isVideoChat(id)))(o.sessionId).catch(() => true))) return false;
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------------------------

const NEWEST = [{ createdAt: "desc" as const }, { id: "desc" as const }];

async function newestProps(db: Db, workspaceId: string, name: string): Promise<unknown> {
  return (await db.adsEvent.findFirst({ where: { workspaceId, name }, orderBy: NEWEST, select: { props: true } }))?.props ?? null;
}
async function ownerLimits(db: Db, workspaceId: string): Promise<OwnerLimits | null> {
  const p = ownerLimitsSchema.safeParse(await newestProps(db, workspaceId, CAPTAIN_LIMITS_EVENT));
  return p.success ? p.data : null;
}
async function decisionsFor(db: Db, workspaceId: string, proposalId: string): Promise<CaptainDecision[]> {
  const rows = await db.adsEvent.findMany({ where: { workspaceId, name: CAPTAIN_DECISION_EVENT, props: { path: ["proposalId"], equals: proposalId } }, orderBy: NEWEST, select: { props: true } });
  return rows.flatMap((r) => { const p = captainDecisionSchema.safeParse(r.props); return p.success && p.data.proposalId === proposalId ? [p.data] : []; });
}
async function loadProposal(db: Db, workspaceId: string, id: string): Promise<{ id: string; p: CaptainProposal }> {
  const row = await db.adsEvent.findFirst({ where: { id, workspaceId, name: CAPTAIN_PROPOSAL_EVENT }, select: { id: true, props: true } });
  if (!row) throw new AdsHttpError(404, "not_found", "We couldn't find that proposal.");
  const p = captainProposalSchema.safeParse(row.props);
  if (!p.success) throw new AdsHttpError(409, "invalid_proposal", "This proposal can't be used. Ask Ozzy for a fresh one. Nothing changed.");
  return { id: row.id, p: p.data };
}

const STATUS_LINE: Record<ProposalStatus, string> = {
  pending: "Waiting for your OK", approved: "Approved", declined: "You declined it", expired: "Expired", executed: "Done", failed: "Couldn't be done",
};

/** Owner-facing detail lines from the proposal's validated arguments (money in the proposal's currency). */
export function proposalDetails(p: CaptainProposal): Array<{ label: string; value: string }> {
  // The engine stores the detail rows it showed (account and campaign names, not just ids) with the proposal.
  const stored = Array.isArray(p.checks.details) ? p.checks.details.flatMap((d) =>
    d && typeof d === "object" && typeof (d as { label?: unknown }).label === "string" && typeof (d as { value?: unknown }).value === "string"
      ? [{ label: (d as { label: string }).label.slice(0, 60), value: (d as { value: string }).value.slice(0, 160) }] : []) : [];
  if (stored.length) return stored.slice(0, 10);
  const a = p.args as Record<string, unknown>;
  const money = (v: unknown) => (typeof v === "number" ? formatMoney(v, p.currency) : null);
  const out: Array<{ label: string; value: string }> = [];
  const add = (label: string, v: string | null | undefined) => { if (v) out.push({ label, value: v.slice(0, 160) }); };
  add("Goal", typeof a.goal === "string" ? a.goal : null);
  add("Campaign", typeof a.metaCampaignId === "string" ? `#${a.metaCampaignId}` : null);
  add("Change", typeof a.change === "string" ? a.change.replace(/_/g, " ") : null);
  add("Hard daily maximum", money(a.dailyMaxMinor));
  if (typeof a.dailyMaxMinor === "number") {
    const plan = hardDailyPlan(a.dailyMaxMinor, typeof a.days === "number" ? a.days : 1);
    if (plan.ok) add("Daily budget set on Meta", formatMoney(plan.dailyBudgetMinor, p.currency));
    if (plan.ok && typeof a.days === "number") add("Campaign spending limit", formatMoney(plan.campaignSpendCapMinor, p.currency));
  }
  add("Monthly maximum", money(a.monthlyMaxMinor));
  add("Days", typeof a.days === "number" ? String(a.days) : null);
  add("Area", typeof a.area === "string" ? a.area : null);
  add("Ads", Array.isArray(a.adIds) ? `${a.adIds.length}` : null);
  add("Stop rule", typeof a.stopRule === "string" ? a.stopRule : null);
  add("Ad account", p.adAccountId);
  return out.slice(0, 10);
}

export async function getProposal(a: TeamAccess, id: string, d: Partial<CaptainDeps> = {}): Promise<CaptainProposalView> {
  const deps = { ...defaults(), ...d };
  const { p } = await loadProposal(deps.db, a.workspace.id, id);
  const decisions = await decisionsFor(deps.db, a.workspace.id, id);
  const latest = decisions[0];
  return {
    id, status: proposalStatus(p, decisions, deps.now()), action: p.action, title: p.title, summary: p.summary, consentText: p.consentText,
    details: proposalDetails(p), expiresAt: p.expiresAt, decision: latest ? { status: latest.status, at: latest.at, note: latest.note } : null,
  };
}

const AWAY_GAP_MS = 30 * 60_000;
const AWAY_FALLBACK_MS = 7 * 86_400_000;

export async function getCaptainState(a: TeamAccess, d: Partial<CaptainDeps> = {}): Promise<CaptainStateView> {
  const deps = { ...defaults(), ...d };
  const { db } = deps;
  const ws = a.workspace;
  const now = deps.now();
  const ttlStart = new Date(now.getTime() - CAPTAIN_PROPOSAL_TTL_HOURS * 3_600_000);
  const [enabled, objectiveProps, limits, memoryRows, proposalRows, lastVisit, conn, mandate] = await Promise.all([
    captainOnForUser(a.user, deps.flag),
    newestProps(db, ws.id, CAPTAIN_OBJECTIVE_EVENT),
    ownerLimits(db, ws.id),
    db.adsEvent.findMany({ where: { workspaceId: ws.id, name: CAPTAIN_MEMORY_EVENT }, orderBy: NEWEST, take: 500, select: { props: true } }),
    db.adsEvent.findMany({ where: { workspaceId: ws.id, name: CAPTAIN_PROPOSAL_EVENT, createdAt: { gte: ttlStart } }, orderBy: NEWEST, take: 50, select: { id: true, props: true, createdAt: true } }),
    // "Previous" Studio activity: the owner's last message before this visit (messages in the last 30 minutes are this visit).
    db.studioMessage.findFirst({ where: { role: "user", createdAt: { lt: new Date(now.getTime() - AWAY_GAP_MS) }, session: { workspaceId: ws.id } }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
    db.metaConnection.findUnique({ where: { workspaceId: ws.id }, select: { adAccountId: true, tokenExpiresAt: true } }),
    db.marketingMandate.findUnique({ where: { workspaceId: ws.id }, select: { state: true, currency: true, authorizationText: true, adAccountId: true } }),
  ]);
  const objective = captainObjectiveSchema.safeParse(objectiveProps);
  const proposals = proposalRows.flatMap((r) => { const p = captainProposalSchema.safeParse(r.props); return p.success ? [{ id: r.id, p: p.data, createdAt: r.createdAt }] : []; });
  const oldest = proposals.reduce<Date | null>((t, x) => (!t || x.createdAt < t ? x.createdAt : t), null);
  const since = new Date(Math.max(lastVisit?.createdAt.getTime() ?? 0, now.getTime() - AWAY_FALLBACK_MS));
  const decisionFrom = oldest && oldest < since ? oldest : since;
  const [decisionRows, actions] = await Promise.all([
    db.adsEvent.findMany({ where: { workspaceId: ws.id, name: CAPTAIN_DECISION_EVENT, createdAt: { gte: decisionFrom } }, orderBy: NEWEST, take: 200, select: { props: true, createdAt: true } }),
    db.marketingAction.findMany({ where: { workspaceId: ws.id, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 20, select: { role: true, summary: true, outcome: true, createdAt: true } }),
  ]);
  const decisions = decisionRows.flatMap((r) => { const p = captainDecisionSchema.safeParse(r.props); return p.success ? [{ ...p.data, createdAt: r.createdAt }] : []; });
  const byProposal = new Map<string, CaptainDecision[]>();
  for (const x of decisions) {
    let list = byProposal.get(x.proposalId);
    if (!list) {
      list = [];
      byProposal.set(x.proposalId, list);
    }
    list.push(x);
  }
  const titles = new Map(proposals.map((x) => [x.id, x.p.title]));
  const away = [
    ...actions.map((x) => ({ at: x.createdAt.toISOString(), role: x.role, summary: x.summary, outcome: x.outcome })),
    ...decisions.filter((x) => x.createdAt >= since && x.status !== "approved")
      .map((x) => ({ at: x.at, role: "captain", summary: x.note ?? `${titles.get(x.proposalId) ?? "A proposal"}: ${STATUS_LINE[x.status]}`, outcome: x.status })),
  ].sort((x, y) => (x.at < y.at ? 1 : -1)).slice(0, 20);
  return {
    enabled,
    objective: objective.success ? objective.data : null,
    limits,
    memory: foldMemory(memoryRows),
    pendingProposals: proposals.filter((x) => proposalStatus(x.p, byProposal.get(x.id) ?? [], now) === "pending")
      .map((x) => ({ id: x.id, title: x.p.title, action: x.p.action, expiresAt: x.p.expiresAt, sessionId: x.p.sessionId })),
    away: { since: since.toISOString(), items: away },
    meta: {
      connected: !!conn,
      accountName: mandate ? adAccountNameFromText(mandate.authorizationText) : null,
      currency: mandate?.currency ?? limits?.currency ?? null,
      needsReconnect: mandate?.state === "needs_reconnect" || (!!conn?.tokenExpiresAt && conn.tokenExpiresAt <= now),
    },
    canSelfManage: canSelfManage(ws),
  };
}

/** POST /api/studio/captain/memory { forget }: tombstone (newest row per key wins in foldMemory). */
export async function forgetMemory(a: TeamAccess, input: unknown, d: Partial<CaptainDeps> = {}): Promise<{ memory: CaptainMemoryFact[] }> {
  const deps = { ...defaults(), ...d };
  const parsed = memoryEditInput.safeParse(input);
  if (!parsed.success) throw new AdsHttpError(400, "invalid_input", "Pick something Ozzy remembers.");
  const key = parsed.data.forget;
  const rows = await deps.db.adsEvent.findMany({ where: { workspaceId: a.workspace.id, name: CAPTAIN_MEMORY_EVENT }, orderBy: NEWEST, take: 500, select: { props: true } });
  const folded = foldMemory(rows);
  const current = folded.find((f) => f.key === key);
  if (current) {
    const tomb: CaptainMemoryFact = { key, value: "", kind: current.kind, source: "owner", sessionId: null, deleted: true, at: deps.now().toISOString() };
    await deps.db.adsEvent.create({ data: { workspaceId: a.workspace.id, userId: a.user.id, name: CAPTAIN_MEMORY_EVENT, props: json(tomb) } });
  }
  return { memory: current ? folded.filter((f) => f.key !== key) : folded };
}

// ---------------------------------------------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------------------------------------------

/** Execution refused with an owner-facing reason (recorded as a failed decision). */
class Refuse extends Error {}

function argsOf<S extends z.ZodObject>(schema: S, args: Record<string, unknown>): z.infer<S> {
  const picked = Object.fromEntries(Object.keys(schema.shape).filter((k) => k in args).map((k) => [k, args[k]]));
  const r = schema.safeParse(picked);
  if (!r.success) throw new Refuse("This proposal's details didn't check out. Ask Ozzy for a fresh one. Nothing changed.");
  return r.data;
}

const sameAccount = (x: string | null | undefined, y: string | null | undefined) => !!x && !!y && stripAct(x) === stripAct(y);

async function captainMaxima(db: Db, workspaceId: string, adAccountId: string, currency: string) {
  const rows = await db.adsEvent.findMany({ where: { workspaceId, name: CAPTAIN_DAILY_MAX_EVENT }, orderBy: NEWEST, take: 200, select: { props: true } });
  return foldCaptainMaxima(rows.map((r) => r.props), adAccountId, currency);
}

/** What Ozzy's running Google campaigns can spend in a day: it shares the owner's limits with Meta. */
async function googleDaily(db: Db, workspaceId: string, currency: string, now: Date, exceptPublishId?: string): Promise<number> {
  const events = await db.adsEvent.findMany({ where: { workspaceId, name: CAPTAIN_GOOGLE_MAX_EVENT }, orderBy: NEWEST, take: 200, select: { props: true } });
  if (!events.length) return 0;
  const rows = await db.googlePublish.findMany({ where: { workspaceId, status: "published" }, select: { id: true, serving: true } });
  const g = googleCommitted(events.map((e) => e.props), rows, currency, now, exceptPublishId);
  if (g.mixed) throw new Refuse("One of your Google campaigns bills in a different currency, so I can't add it up with this one. Nothing changed.");
  return g.dailyMinor;
}

/** Google's daily share next to this much Meta spend a day; refuses when the two together could pass the owner's daily or monthly maximum. */
async function googleShare(db: Db, workspaceId: string, limits: OwnerLimits, metaDailyMinor: number, now: Date): Promise<number> {
  const google = await googleDaily(db, workspaceId, limits.currency, now);
  if (!google) return 0;
  const problem = combinedLimitProblem({ limits, currency: limits.currency, googleDailyMinor: google, metaDailyMinor, metaMonthlyLimitMinor: null });
  if (problem) throw new Refuse(`${problem} Nothing changed.`);
  return google;
}

/** Owner limits must exist, be in the proposal's currency, and leave room for this daily max next to Captain's other maximums. */
async function withinLimits(db: Db, ws: AdsWorkspace, p: CaptainProposal, dailyMaxMinor: number, target: { mandate: true } | { campaignId: string }): Promise<OwnerLimits> {
  const limits = await ownerLimits(db, ws.id);
  if (!limits) throw new Refuse("You haven't approved spending limits with Ozzy yet, so nothing can spend. Ask Ozzy to propose limits first. Nothing changed.");
  if (limits.currency !== p.currency) throw new Refuse(`Your approved limits are in ${limits.currency}, but this proposal is in ${p.currency}. Nothing changed.`);
  if (dailyMaxMinor > limits.dailyMaxMinor) throw new Refuse(`${formatMoney(dailyMaxMinor, p.currency)} a day is above your approved daily maximum of ${formatMoney(limits.dailyMaxMinor, p.currency)}. Nothing changed.`);
  if (p.adAccountId) {
    const max = await captainMaxima(db, ws.id, p.adAccountId, p.currency);
    let others = "mandate" in target ? 0 : max.mandate?.dailyMaxMinor ?? 0;
    for (const [id, r] of max.campaigns) if ("mandate" in target || id !== target.campaignId) others += r.dailyMaxMinor;
    others += await googleShare(db, ws.id, limits, others + dailyMaxMinor, new Date());
    if (others + dailyMaxMinor > limits.dailyMaxMinor) {
      throw new Refuse(`With what Ozzy already runs (${formatMoney(others, p.currency)} a day at most), this would go over your approved daily maximum of ${formatMoney(limits.dailyMaxMinor, p.currency)}. Nothing changed.`);
    }
  }
  return limits;
}

function dailyPlan(dailyMaxMinor: number, days = 1) {
  const plan = hardDailyPlan(dailyMaxMinor, days);
  if (!plan.ok) throw new Refuse(`${plan.reason} Nothing changed.`);
  return plan;
}

async function readCampaign(deps: CaptainDeps, ws: AdsWorkspace, campaignId: string, adAccountId: string): Promise<MetaCampaignSummary> {
  let camp: MetaCampaignSummary;
  try {
    camp = await deps.campaign(ws.id, campaignId);
  } catch (e) {
    throw new Refuse(e instanceof AdsHttpError ? `${e.message} Nothing changed.` : `I couldn't read campaign #${campaignId} from Meta just now. Nothing changed.`);
  }
  if (camp.id !== campaignId || !sameAccount(camp.accountId, adAccountId)) throw new Refuse(`Campaign #${campaignId} isn't in the ad account you connected. Nothing changed.`);
  if (camp.status === "DELETED" || camp.status === "ARCHIVED") throw new Refuse(`Campaign #${campaignId} is ${camp.status.toLowerCase()} on Meta. Nothing changed.`);
  return camp;
}

function maxRecord(o: Omit<CaptainDailyMax, "v">): Prisma.InputJsonValue {
  return json(captainDailyMaxSchema.parse({ v: 1, ...o }));
}

type Outcome = { note: string; receipts: Record<string, unknown> };

async function executeLimits(deps: CaptainDeps, a: TeamAccess, id: string, p: CaptainProposal): Promise<Outcome> {
  const { db } = deps;
  const args = argsOf(CAPTAIN_TOOLS.propose_limits, p.args);
  if (args.dailyMaxMinor > args.monthlyMaxMinor) throw new Refuse("The daily maximum can't be above the monthly maximum. Nothing changed.");
  dailyPlan(args.dailyMaxMinor);
  const mandate = await db.marketingMandate.findUnique({ where: { workspaceId: a.workspace.id }, select: { currency: true, adAccountId: true } });
  if (mandate && mandate.currency !== p.currency) throw new Refuse(`Your ad account is billed in ${mandate.currency}, but these limits are in ${p.currency}. Nothing changed.`);
  const now = deps.now();
  const limits: OwnerLimits = { dailyMaxMinor: args.dailyMaxMinor, monthlyMaxMinor: args.monthlyMaxMinor, currency: p.currency, preapproved: [], setAt: now.toISOString(), setByUserId: a.user.id };
  await db.adsEvent.create({ data: { workspaceId: a.workspace.id, userId: a.user.id, name: CAPTAIN_LIMITS_EVENT, props: json({ ...limits, proposalId: id }) } });
  // Lowering the limits lowers every running Captain maximum above it (never raises one).
  let lowered = 0;
  const account = p.adAccountId ?? mandate?.adAccountId;
  if (account) {
    const max = await captainMaxima(db, a.workspace.id, account, p.currency);
    const toLower = [max.mandate, ...max.campaigns.values()].filter((r): r is NonNullable<typeof r> => !!r && r.dailyMaxMinor > limits.dailyMaxMinor);
    if (toLower.length) {
      await Promise.all(toLower.map((r) => db.adsEvent.create({ data: { workspaceId: a.workspace.id, userId: a.user.id, name: CAPTAIN_DAILY_MAX_EVENT, props: maxRecord({ ...r, dailyMaxMinor: limits.dailyMaxMinor, proposalId: id, setByUserId: a.user.id, at: now.toISOString() }) } })));
      lowered = toLower.length;
    }
  }
  return {
    note: `Your limits are set: at most ${formatMoney(limits.dailyMaxMinor, p.currency)} a day and ${formatMoney(limits.monthlyMaxMinor, p.currency)} a month across everything Ozzy runs.${lowered ? ` ${lowered} running maximum${lowered === 1 ? " was" : "s were"} lowered to fit.` : ""}`,
    receipts: { limits, lowered },
  };
}

/** Mandate + Meta connection on the proposal's account, in its currency. */
async function activeMandateFor(db: Db, ws: AdsWorkspace, p: CaptainProposal) {
  const [m, conn] = await Promise.all([
    db.marketingMandate.findUnique({ where: { workspaceId: ws.id } }),
    db.metaConnection.findUnique({ where: { workspaceId: ws.id }, select: { adAccountId: true } }),
  ]);
  if (!conn) throw new Refuse("Meta isn't connected anymore. Reconnect it, then ask Ozzy again. Nothing changed.");
  if (!m || m.status !== "active") throw new Refuse("You don't have an active ad budget with Ozzy's team yet. Approve a launch with Ozzy first, then I can look after existing campaigns. Nothing changed.");
  if (!sameAccount(p.adAccountId, m.adAccountId) || !sameAccount(conn.adAccountId, m.adAccountId)) throw new Refuse("This proposal was made for a different ad account than the one you authorized. Nothing changed.");
  if (m.currency !== p.currency) throw new Refuse(`Your ad account is billed in ${m.currency}, but this proposal is in ${p.currency}. Nothing changed.`);
  return m;
}

async function executeDelegate(deps: CaptainDeps, a: TeamAccess, id: string, p: CaptainProposal): Promise<Outcome> {
  const { db } = deps;
  const ws = a.workspace;
  const args = argsOf(CAPTAIN_TOOLS.propose_delegate, p.args);
  const m = await activeMandateFor(db, ws, p);
  await withinLimits(db, ws, p, args.dailyMaxMinor, { campaignId: args.metaCampaignId });
  const plan = dailyPlan(args.dailyMaxMinor);
  await readCampaign(deps, ws, args.metaCampaignId, m.adAccountId);
  const now = deps.now();
  // The engine's monitor and budget clamp read this record; written first so the campaign is never run without it.
  await db.adsEvent.create({ data: { workspaceId: ws.id, userId: a.user.id, name: CAPTAIN_DAILY_MAX_EVENT, props: maxRecord({
    scope: "campaign", adAccountId: m.adAccountId, metaCampaignId: args.metaCampaignId, dailyMaxMinor: args.dailyMaxMinor, currency: p.currency, totalCapMinor: null,
    proposalId: id, setByUserId: a.user.id, at: now.toISOString() }) } });
  let view;
  try {
    view = await deps.delegate(a, { metaCampaignId: args.metaCampaignId, dailyBudgetCeiling: plan.dailyBudgetMinor / 100, keepRunningOnCancel: false, agreed: true }, {}, { consentText: p.consentText });
  } catch (e) {
    if (e instanceof AdsHttpError) throw new Refuse(`${e.message} Nothing changed.`);
    throw e;
  }
  return {
    note: `Ozzy's team now looks after campaign #${args.metaCampaignId}: daily budget at most ${formatMoney(plan.dailyBudgetMinor, p.currency)}, paused if today's spend reaches ${formatMoney(args.dailyMaxMinor, p.currency)}.`,
    receipts: { delegationId: view.id, metaCampaignId: args.metaCampaignId, dailyBudgetCeilingMinor: view.dailyBudgetCeilingMinor, dailyMaxMinor: args.dailyMaxMinor, state: view.state },
  };
}

async function executeChange(deps: CaptainDeps, a: TeamAccess, id: string, p: CaptainProposal): Promise<Outcome> {
  const { db } = deps;
  const ws = a.workspace;
  const args = argsOf(CAPTAIN_TOOLS.propose_change, p.args);
  const notMine = `Campaign #${args.metaCampaignId} isn't handed to Ozzy, so I won't touch it. Nothing changed.`;
  const del = await db.marketingDelegation.findFirst({ where: { workspaceId: ws.id, metaCampaignId: args.metaCampaignId, status: "active" } });
  if (!del) throw new Refuse(notMine);
  const m = await activeMandateFor(db, ws, p);
  if (!sameAccount(del.adAccountId, m.adAccountId)) throw new Refuse(notMine);
  const camp = await readCampaign(deps, ws, args.metaCampaignId, m.adAccountId);
  if (args.change === "pause") {
    // A stop request for this delegation only: the engine's next team check (team-delegation.ts stopRequested) pauses and confirms it.
    const dedupeKey = delegatedStopKey(del);
    await db.marketingAction.upsert({ where: { dedupeKey }, update: {}, create: { workspaceId: ws.id, dedupeKey, role: "director", kind: "delegation_pause_requested",
      summary: `You asked to pause only campaign #${args.metaCampaignId}. Check the latest Meta status before assuming spend has stopped.`,
      metaObjectId: args.metaCampaignId, evidence: { ownerId: a.user.id, delegationId: del.id, proposalId: id, consentedAt: del.consentedAt.toISOString() } } });
    return { note: `Pause requested for campaign #${args.metaCampaignId} only. Ozzy's team pauses it on its next check (within 15 minutes); until Meta confirms, it may still spend.`, receipts: { delegationId: del.id, request: "pause", metaStatus: camp.status } };
  }
  if (args.change === "resume") {
    throw new Refuse(camp.status === "ACTIVE"
      ? `Campaign #${args.metaCampaignId} is already running on Meta. Nothing changed.`
      : `I can't restart a paused campaign from chat. Turn it on in Ads Manager and Ozzy's team keeps it inside your daily maximum (if you asked Ozzy to pause it, take it back on your team page first). Nothing changed.`);
  }
  if (!args.dailyMaxMinor) throw new Refuse("This change has no daily maximum. Ask Ozzy for a fresh one. Nothing changed.");
  await withinLimits(db, ws, p, args.dailyMaxMinor, { campaignId: args.metaCampaignId });
  const plan = dailyPlan(args.dailyMaxMinor);
  const now = deps.now();
  await db.adsEvent.create({ data: { workspaceId: ws.id, userId: a.user.id, name: CAPTAIN_DAILY_MAX_EVENT, props: maxRecord({
    scope: "campaign", adAccountId: m.adAccountId, metaCampaignId: args.metaCampaignId, dailyMaxMinor: args.dailyMaxMinor, currency: p.currency, totalCapMinor: null,
    proposalId: id, setByUserId: a.user.id, at: now.toISOString() }) } });
  await db.marketingAction.create({ data: { workspaceId: ws.id, role: "director", kind: "limit_changed", metaObjectId: args.metaCampaignId, dedupeKey: `captain-max:${id}`,
    summary: `You set a hard daily maximum of ${formatMoney(args.dailyMaxMinor, p.currency)} for campaign #${args.metaCampaignId}.`,
    evidence: { proposalId: id, delegationId: del.id, dailyMaxMinor: args.dailyMaxMinor, dailyBudgetMinor: plan.dailyBudgetMinor } } });
  const capped = plan.dailyBudgetMinor > del.dailyBudgetCeilingMinor;
  return {
    note: `Campaign #${args.metaCampaignId} now has a hard daily maximum of ${formatMoney(args.dailyMaxMinor, p.currency)}: the team keeps its daily budget at or under ${formatMoney(Math.min(plan.dailyBudgetMinor, del.dailyBudgetCeilingMinor), p.currency)} and pauses it if today's spend reaches the maximum.${capped ? ` The team never raises a budget, so it stays under the ${formatMoney(del.dailyBudgetCeilingMinor, p.currency)} a day you agreed when you handed it over.` : ""}`,
    receipts: { delegationId: del.id, dailyMaxMinor: args.dailyMaxMinor, dailyBudgetMinor: plan.dailyBudgetMinor, ceilingMinor: del.dailyBudgetCeilingMinor },
  };
}

/** Komendly's own account only, under komendly-self.ts rules. No Purchase-objective launcher exists, so this always refuses today. */
async function executePurchaseLaunch(deps: CaptainDeps, a: TeamAccess, p: CaptainProposal, dailyBudgetMinor: number): Promise<never> {
  if (!sameAccount(p.adAccountId, SELF_AD_ACCOUNT.id)) throw new Refuse("I can't launch purchase campaigns for your account yet, only lead campaigns. Nothing changed.");
  const rows = await deps.db.adsEvent.findMany({ where: { name: SELF_MANDATE_EVENT }, orderBy: NEWEST, take: 1, select: { props: true } });
  const check = checkSelfAdChange(dailyBudgetMinor, effectiveSelfAdCap(foldSelfMandate(rows)));
  if (!check.allowed) throw new Refuse(`Komendly's own purchase campaigns are closed for spending (${check.reason}). Nothing changed.`);
  throw new Refuse("Purchase campaigns can't be launched by code yet; Komendly's ads team launches them by hand after your OK. Nothing changed.");
}

const AUTH_TEXT = /I authorize Komendly[\s\S]*?Results are not guaranteed\./;

async function anyFlag(deps: CaptainDeps, keys: readonly string[]): Promise<boolean> {
  return (await Promise.all(keys.map((k) => deps.flag(k)))).some(Boolean);
}
const asRefusal = (e: unknown, tail: string) => (e instanceof AdsHttpError ? new Refuse(`${e.message} ${tail}`) : e);

/**
 * Owner-approved SALES campaign in the customer's own ad account (flag sys_ozzy_captain_sales). Everything is re-checked
 * first; then, in this order: an empty PAUSED sales campaign with a lifetime spending limit (it can't spend: no ad sets),
 * the campaign's hard daily maximum, the team mandate (shared monthly limit), the hand-over to Ozzy's team, the monthly
 * limit for the publish path's monitor, and finally the publish job that adds the owner's ads. Spend starts only the way
 * the publish path starts it (meta_activate); from then on the team keeps it inside the daily maximum and pauses on request.
 */
async function executeSalesLaunch(deps: CaptainDeps, a: TeamAccess, id: string, p: CaptainProposal): Promise<Outcome> {
  const { db } = deps;
  const ws = a.workspace;
  const args = argsOf(CAPTAIN_TOOLS.propose_launch, p.args);
  const access = await deps.metaAccess(ws);
  if (access === "upgrade") throw new Refuse("Sales campaigns need a paid Komendly plan. Upgrade, then ask Ozzy again. Nothing changed.");
  if (access !== "ok") throw new Refuse("Publishing ads to Meta isn't switched on for your account yet, so I can't launch a sales campaign. Nothing changed.");
  const adIds = [...new Set(args.adIds)];
  if (!adIds.length) throw new Refuse("Pick the Komendly ads to run first. Nothing changed.");
  const limits = await withinLimits(db, ws, p, args.dailyMaxMinor, { campaignId: "" });
  const [conn, existing, ads] = await Promise.all([
    db.metaConnection.findUnique({ where: { workspaceId: ws.id }, select: { adAccountId: true, pageId: true } }),
    db.marketingMandate.findUnique({ where: { workspaceId: ws.id }, select: { status: true, campaignId: true, adAccountId: true, currency: true, monthlyLimitMinor: true, leadEmail: true, privacyUrl: true } }),
    db.ad.findMany({ where: { workspaceId: ws.id, id: { in: adIds } }, select: { id: true, runId: true, status: true, qcReport: true } }),
  ]);
  if (!conn?.adAccountId || !conn.pageId) throw new Refuse("Connect Meta and pick your ad account and Facebook Page first. Nothing changed.");
  if (!sameAccount(conn.adAccountId, p.adAccountId)) throw new Refuse("This proposal was made for a different ad account than the one connected now. Nothing changed.");
  if (ads.length !== adIds.length) throw new Refuse("One of the ads in this proposal isn't in your workspace anymore. Nothing changed.");
  if (ads.some((ad) => ad.status !== "ready" || (ad.qcReport as { pass?: unknown } | null)?.pass !== true)) throw new Refuse("Only finished ads that passed quality checks can run. Nothing changed.");
  const runIds = [...new Set(ads.map((ad) => ad.runId))];
  if (runIds.length !== 1) throw new Refuse("The ads you picked come from different ad packs. Ask Ozzy for a launch with ads from one pack. Nothing changed.");
  const active = existing?.status === "active" ? existing : null;
  if (active && (!sameAccount(active.adAccountId, conn.adAccountId) || active.currency !== p.currency)) throw new Refuse("Ozzy's team runs your ads in a different ad account or currency than this proposal. Nothing changed.");
  if (!active && existing?.campaignId) throw new Refuse("Your earlier campaign with Ozzy's team is paused. Turn it back on on your team page first, then ask Ozzy again. Nothing changed.");
  const plan = salesLaunchPlan({ dailyMaxMinor: args.dailyMaxMinor, days: args.days, ownerMonthlyMaxMinor: limits.monthlyMaxMinor, sharedMonthlyLimitMinor: active?.monthlyLimitMinor ?? null, currency: p.currency });
  if (!plan.ok) throw new Refuse(`${plan.reason} Nothing changed.`);
  const shown = AUTH_TEXT.exec(p.consentText)?.[0];
  if (!shown || !shown.includes(formatMoney(plan.monthlyLimitMinor, p.currency))) throw new Refuse("This launch didn't include the monthly authorization you agree to. Ask Ozzy for a fresh proposal. Nothing changed.");
  try { await deps.checkAssets(ws.id, { adAccountId: conn.adAccountId, pageId: conn.pageId }); }
  catch (e) { throw asRefusal(e, "Nothing changed."); }
  const [currencyRes, pixelsRes] = await Promise.all([
    deps.accountCurrency(ws.id, conn.adAccountId).then((value) => ({ ok: true as const, value }), () => ({ ok: false as const })),
    deps.pixels(ws.id, conn.adAccountId).then((value) => ({ ok: true as const, value }), () => ({ ok: false as const })),
  ]);
  if (!currencyRes.ok) throw new Refuse("Meta didn't confirm your ad account's currency just now. Check your Meta connection and try again. Nothing changed.");
  if (currencyRes.value !== p.currency) throw new Refuse(`Your ad account is billed in ${currencyRes.value}, but this proposal is in ${p.currency}. Ask Ozzy for a fresh proposal. Nothing changed.`);
  if (!pixelsRes.ok) throw new Refuse("Meta didn't show your ad account's pixels just now. Try again in a minute. Nothing changed.");
  const pick = pickSalesPixel(pixelsRes.value, args.pixelId);
  if (!pick.ok) throw new Refuse(`${pick.reason} Nothing changed.`);
  const pixel = pick.pixel;
  const countries = args.countries ?? ["US"];

  // 1. The campaign: PAUSED, no ad sets yet (it can't spend), with Meta's lifetime spending limit as the backstop.
  const now = deps.now();
  let campaignId: string;
  try { campaignId = await deps.createSalesCampaign(ws.id, conn.adAccountId, { name: `Komendly · ${args.title} · ${now.toISOString().slice(0, 10)}`.slice(0, 200), spendCapMinor: plan.campaignSpendCapMinor }); }
  catch (e) { throw e instanceof AdsHttpError ? asRefusal(e, "Nothing changed.") : new Refuse("Meta didn't create the campaign just now. Try again in a minute. Nothing changed."); }
  const left = `Campaign #${campaignId} was created paused with no ads, so it can't spend.`;
  // 2. Its hard daily maximum: the team's monitor and budget clamp read this record.
  await db.adsEvent.create({ data: { workspaceId: ws.id, userId: a.user.id, name: CAPTAIN_DAILY_MAX_EVENT, props: maxRecord({
    scope: "campaign", adAccountId: conn.adAccountId, metaCampaignId: campaignId, dailyMaxMinor: args.dailyMaxMinor, currency: p.currency, totalCapMinor: null,
    proposalId: id, setByUserId: a.user.id, at: now.toISOString() }) } });
  // 3. The team's authorization and monthly limit. A sales-only mandate has no lead campaign of its own (launchedAt set, campaignId null).
  if (!active) {
    const fields = {
      status: "active", state: "live", stateReason: null, monthlyLimitMinor: plan.monthlyLimitMinor, currency: p.currency, zips: [] as string[],
      leadEmail: existing?.leadEmail ?? a.user.email, privacyUrl: existing?.privacyUrl ?? null, adAccountId: conn.adAccountId, pageId: conn.pageId,
      authorizedAt: now, authorizedByUserId: a.user.id, authorizationText: shown, termsVersion: TEAM_TERMS_VERSION, launchedAt: now, campaignId: null,
    };
    await db.marketingMandate.upsert({ where: { workspaceId: ws.id }, create: { workspaceId: ws.id, ...fields }, update: fields });
    await db.marketingAction.create({ data: { workspaceId: ws.id, role: "director", kind: "authorized", summary: `You authorized Ozzy's team to run sales ads with a limit of ${formatMoney(plan.monthlyLimitMinor, p.currency)} a month.`, evidence: { proposalId: id, goal: "purchases" } } });
    await db.adsEvent.create({ data: { workspaceId: ws.id, userId: a.user.id, name: TEAM_EVENTS.authorized, props: json({ monthlyLimitMinor: plan.monthlyLimitMinor, currency: p.currency, zips: 0, termsVersion: TEAM_TERMS_VERSION, rehire: !!existing, source: "captain_sales" }) } });
  }
  // 4. Hand it to Ozzy's team (daily budget ceiling, daily maximum, "pause this" requests).
  let view;
  try {
    view = await deps.delegate(a, { metaCampaignId: campaignId, dailyBudgetCeiling: plan.dailyBudgetMinor / 100, keepRunningOnCancel: false, agreed: true }, {}, { consentText: p.consentText });
  } catch (e) { throw asRefusal(e, `${left} No ads were added.`); }
  // 5. The publish path's monthly-limit monitor, then 6. the ads (publish_meta fills this campaign; meta_activate decides if it turns on).
  let job;
  try {
    await deps.ensureLimit({ workspaceId: ws.id, userId: a.user.id }, { adAccountId: conn.adAccountId, monthlyLimitMinor: plan.monthlyLimitMinor });
    job = await deps.publish({ runId: runIds[0]!, adIds: adIds.slice().sort(), adAccountId: conn.adAccountId, pageId: conn.pageId, goal: "sales", countries },
      { workspaceId: ws.id, userId: a.user.id }, { totalDailyBudgetMinor: plan.dailyBudgetMinor, pixelId: pixel.id, spendCapMinor: plan.campaignSpendCapMinor, campaignId });
  } catch (e) { throw asRefusal(e, `${left} No ads were added.`); }
  const autoOn = await anyFlag(deps, metaActivateFlagKeys(ws.id));
  await db.marketingAction.create({ data: { workspaceId: ws.id, role: "launch", kind: "campaign_launched", metaObjectId: campaignId, dedupeKey: `captain-sales:${id}`,
    summary: `Sales campaign "${args.title}" created with ${adIds.length} ad${adIds.length === 1 ? "" : "s"}: daily budget ${formatMoney(plan.dailyBudgetMinor, p.currency)}, hard daily maximum ${formatMoney(args.dailyMaxMinor, p.currency)}, pixel ${pixel.id}.`,
    evidence: { proposalId: id, goal: "purchases", objective: "OUTCOME_SALES", optimization: "PURCHASE", pixelId: pixel.id, jobId: job.jobId, delegationId: view.id } } });
  await db.adsEvent.create({ data: { workspaceId: ws.id, userId: a.user.id, name: TEAM_EVENTS.launched, props: json({ goal: "purchases", campaignId, proposalId: id, jobId: job.jobId, source: "captain" }) } });
  return {
    note: `Approved: Ozzy is adding your ${adIds.length} ad${adIds.length === 1 ? "" : "s"} to sales campaign #${campaignId} (optimized for purchases on your website) with a daily budget of ${formatMoney(plan.dailyBudgetMinor, p.currency)}. Ozzy's team pauses it if a day's spend reaches ${formatMoney(args.dailyMaxMinor, p.currency)} and keeps all your ads within ${formatMoney(plan.monthlyLimitMinor, p.currency)} a month. ${autoOn ? "It turns on once the ads are in place (Meta still reviews them)." : "It stays paused until you turn it on in Ads Manager."} Sales are not guaranteed.`,
    receipts: { campaignId, jobId: job.jobId, delegationId: view.id, pixelId: pixel.id, objective: "OUTCOME_SALES", monthlyLimitMinor: plan.monthlyLimitMinor, dailyBudgetMinor: plan.dailyBudgetMinor, dailyMaxMinor: args.dailyMaxMinor, campaignSpendCapMinor: plan.campaignSpendCapMinor, ads: adIds.length, countries },
  };
}

async function executeLaunch(deps: CaptainDeps, a: TeamAccess, id: string, p: CaptainProposal): Promise<Outcome> {
  const { db } = deps;
  const ws = a.workspace;
  const args = argsOf(CAPTAIN_TOOLS.propose_launch, p.args);
  const plan = dailyPlan(args.dailyMaxMinor, args.days);
  if (args.goal === "purchases") {
    // Komendly's own account keeps its own rules; a customer's account needs the sales flag (off = refused exactly as before).
    if (!sameAccount(p.adAccountId, SELF_AD_ACCOUNT.id) && (await anyFlag(deps, captainSalesFlagKeys(ws.id)))) return executeSalesLaunch(deps, a, id, p);
    return executePurchaseLaunch(deps, a, p, plan.dailyBudgetMinor);
  }
  const limits = await withinLimits(db, ws, p, args.dailyMaxMinor, { mandate: true });
  const [conn, existing, ads] = await Promise.all([
    db.metaConnection.findUnique({ where: { workspaceId: ws.id }, select: { adAccountId: true, pageId: true } }),
    db.marketingMandate.findUnique({ where: { workspaceId: ws.id }, select: { status: true, campaignId: true, leadEmail: true, privacyUrl: true } }),
    db.ad.count({ where: { workspaceId: ws.id, id: { in: args.adIds } } }),
  ]);
  if (!conn?.adAccountId || !conn.pageId) throw new Refuse("Connect Meta and pick your ad account and Facebook Page first. Nothing changed.");
  if (!sameAccount(conn.adAccountId, p.adAccountId)) throw new Refuse("This proposal was made for a different ad account than the one connected now. Nothing changed.");
  if (existing?.status === "active") throw new Refuse("Ozzy's team is already running your lead campaign. Ask Ozzy to change it instead. Nothing changed.");
  if (ads !== new Set(args.adIds).size) throw new Refuse("One of the ads in this proposal isn't in your workspace anymore. Nothing changed.");
  const zips = [...new Set((args.area ?? "").match(/\b\d{5}\b/g) ?? [])];
  if (!zips.length) throw new Refuse("A lead campaign needs the ZIP codes you serve. Tell Ozzy your ZIP codes and ask again. Nothing changed.");
  const monthlyLimitMinor = Math.min(limits.monthlyMaxMinor, plan.campaignSpendCapMinor, MAX_MONTHLY_LIMIT_MINOR);
  if (monthlyLimitMinor < MIN_MONTHLY_LIMIT_MINOR) {
    throw new Refuse(`Lead campaigns need at least ${formatMoney(MIN_MONTHLY_LIMIT_MINOR, p.currency)} to spend so Meta can learn; this one allows ${formatMoney(monthlyLimitMinor, p.currency)}. Raise the days or the daily maximum. Nothing changed.`);
  }
  const shown = AUTH_TEXT.exec(p.consentText)?.[0];
  if (!shown) throw new Refuse("This launch didn't include the monthly authorization you agree to. Ask Ozzy for a fresh proposal. Nothing changed.");
  // Confirm the account's billing currency with Meta BEFORE anything is written: a mismatch must leave no record and no mandate.
  let accountCurrency: string;
  try { accountCurrency = await deps.accountCurrency(ws.id, conn.adAccountId); }
  catch { throw new Refuse("Meta didn't confirm your ad account's currency just now. Check your Meta connection and try again. Nothing changed."); }
  if (accountCurrency !== p.currency) throw new Refuse(`Your ad account is billed in ${accountCurrency}, but this proposal is in ${p.currency}. Ask Ozzy for a fresh proposal. Nothing changed.`);
  const now = deps.now();
  // Written before the mandate exists, so the team never runs this campaign without the hard daily maximum.
  await db.adsEvent.create({ data: { workspaceId: ws.id, userId: a.user.id, name: CAPTAIN_DAILY_MAX_EVENT, props: maxRecord({
    scope: "mandate", adAccountId: conn.adAccountId, metaCampaignId: null, dailyMaxMinor: args.dailyMaxMinor, currency: p.currency,
    // The lifetime backstop only fits a campaign created from zero spend (a fresh one).
    totalCapMinor: existing?.campaignId ? null : plan.campaignSpendCapMinor, proposalId: id, setByUserId: a.user.id, at: now.toISOString() }) } });
  let mandate;
  try {
    mandate = await deps.authorize(a, {
      monthlyLimit: monthlyLimitMinor / 100, zips, leadEmail: existing?.leadEmail ?? a.user.email, privacyUrl: existing?.privacyUrl ?? null, agreed: true, authorizationText: shown,
    }, {}, { selfService: true });
  } catch (e) {
    if (e instanceof AdsHttpError) throw new Refuse(`${e.message} Nothing changed.`);
    throw e;
  }
  if (mandate.currency !== p.currency) throw new Refuse(`Your ad account is billed in ${mandate.currency}, not ${p.currency}. Pause on your team page and ask Ozzy again.`);
  return {
    note: `Approved: Ozzy's team launches your lead campaign with a daily budget of ${formatMoney(plan.dailyBudgetMinor, p.currency)}, pauses it if a day's spend reaches ${formatMoney(args.dailyMaxMinor, p.currency)}, and spends at most ${formatMoney(monthlyLimitMinor, p.currency)} a month. Meta confirms the launch within about 15 minutes.`,
    receipts: { mandateStatus: mandate.status, monthlyLimitMinor, dailyBudgetMinor: plan.dailyBudgetMinor, dailyMaxMinor: args.dailyMaxMinor, campaignSpendCapMinor: plan.campaignSpendCapMinor, zips: zips.length },
  };
}

// ---------- ads pack (credits) ----------

async function executeAdsPack(deps: CaptainDeps, a: TeamAccess, id: string, p: CaptainProposal): Promise<Outcome> {
  const r = adsPackArgsSchema.safeParse(p.args);
  if (!r.success) throw new Refuse("This proposal's details didn't check out. Ask Ozzy for a fresh one. Nothing was charged.");
  const args = r.data;
  const seed = RunSeedSchema.safeParse(args.seed);
  if (!seed.success) throw new Refuse("This proposal's brief didn't check out. Ask Ozzy for a fresh one. Nothing was charged.");
  // The price the owner saw must still be the price (plan changed since = refuse, never charge more than the card said).
  const unlimited = isUnlimitedPlan(a.workspace, deps.now());
  const credits = adsPackCredits({ count: args.count, ratios: args.ratios, motion: args.motion, unlimited });
  if (credits !== args.credits) throw new Refuse(`The price changed since Ozzy prepared this (now ${credits} credits, the card said ${args.credits}). Ask Ozzy for a fresh card. Nothing was charged.`);
  let out: { runId: string; resumed: boolean };
  try {
    out = await deps.startRun({ url: args.url, count: args.count, ratios: args.ratios, motion: args.motion, seed: seed.data }, { user: a.user, workspace: a.workspace, fp: deps.fp });
  } catch (e) {
    if (e instanceof AdsHttpError) {
      const tail = e.code === "insufficient_credits" ? ` Get credits: ${APP_PAGES.billing.href}` : e.code === "brand_limit" ? ` Plans: ${APP_PAGES.pricing.href}` : "";
      throw new Refuse(`${e.message} Nothing was charged.${tail}`);
    }
    throw e;
  }
  // The existing "ads ready" follow-up posts the pack into this chat when it's done.
  await deps.db.adsEvent.create({ data: { workspaceId: a.workspace.id, userId: a.user.id, name: CAPTAIN_FOLLOWUP_EVENT, runId: out.runId,
    props: json({ kind: "ads_ready", sessionId: p.sessionId, ref: out.runId, postedMessageId: null, at: deps.now().toISOString() } satisfies CaptainFollowup) } });
  return {
    note: `Started: ${args.count} ads for ${args.domain} (${credits ? `${credits} credits reserved` : "0 credits"}). I'll post them here when they're ready, usually 10-20 minutes. Follow along: /ads/runs/${out.runId}`,
    receipts: { runId: out.runId, href: `/ads/runs/${out.runId}`, credits, domain: args.domain },
  };
}

// ---------- Google Ads (create paused / start / pause a campaign Komendly made) ----------

const googleRefusal = (e: unknown): never => { throw e instanceof AdsHttpError ? new Refuse(`${e.message} Nothing changed.`) : e; };

/** The connected Google Ads account, still the one on the card. `spends` also needs the switch, a paid plan and an account Google lets run ads. */
async function googleConn(deps: CaptainDeps, a: TeamAccess, p: CaptainProposal, customerId: unknown, spends: boolean): Promise<GoogleAdsConnection> {
  const [flagOn, access, conn] = await Promise.all([
    spends ? deps.flag(CAPTAIN_GOOGLE_FLAG) : Promise.resolve(true),
    spends ? deps.googleAccess(a.workspace) : Promise.resolve("ok" as const),
    deps.db.googleAdsConnection.findUnique({ where: { workspaceId: a.workspace.id } }),
  ]);
  if (spends) {
    if (!flagOn) throw new Refuse(`Google campaigns from this chat are switched off right now. You can still set one up here: ${APP_PAGES.google_ads.href}. Nothing changed.`);
    if (access !== "ok") throw new Refuse(access === "not_paid" ? "Running your ads on Google is part of the paid plans. Nothing changed." : "Google Ads isn't switched on in Komendly right now. Nothing changed.");
  }
  if (!conn?.customerId) throw new Refuse(`Google Ads isn't connected anymore. Connect it, then ask Ozzy again: ${APP_PAGES.google_ads.href}. Nothing changed.`);
  if (conn.customerId !== customerId) throw new Refuse("This card was made for a different Google Ads account than the one connected now. Nothing changed.");
  if (spends) {
    if (conn.currency !== p.currency) throw new Refuse(`Your Google Ads account bills in ${conn.currency ?? "an unknown currency"}, but this card is in ${p.currency}. Nothing changed.`);
    const ready = await deps.googleReady(conn);
    if (!ready.canPublish) throw new Refuse(`Google Ads isn't ready: ${ready.blockers.join(" ") || "Google didn't confirm this account can run ads."} Nothing changed.`);
  }
  return conn;
}

/** The owner's limits hold Google and Meta together, by day and by month. */
async function googleWithinLimits(deps: CaptainDeps, a: TeamAccess, p: CaptainProposal, dailyMaxMinor: number, exceptPublishId?: string): Promise<void> {
  const { db } = deps;
  const limits = await ownerLimits(db, a.workspace.id);
  if (!limits) throw new Refuse("You haven't approved spending limits with Ozzy yet, so nothing can spend. Ask Ozzy to propose limits first. Nothing changed.");
  if (limits.currency !== p.currency) throw new Refuse(`Your approved limits are in ${limits.currency}, but this card is in ${p.currency}. Nothing changed.`);
  const [mandate, meta, others] = await Promise.all([
    db.marketingMandate.findUnique({ where: { workspaceId: a.workspace.id }, select: { adAccountId: true, monthlyLimitMinor: true } }),
    db.metaConnection.findUnique({ where: { workspaceId: a.workspace.id }, select: { adAccountId: true } }),
    googleDaily(db, a.workspace.id, p.currency, deps.now(), exceptPublishId),
  ]);
  const account = mandate?.adAccountId ?? meta?.adAccountId;
  const max = account ? await captainMaxima(db, a.workspace.id, account, p.currency) : null;
  const metaDailyMinor = max ? (max.mandate?.dailyMaxMinor ?? 0) + [...max.campaigns.values()].reduce((s, r) => s + r.dailyMaxMinor, 0) : 0;
  const problem = combinedLimitProblem({ limits, currency: p.currency, googleDailyMinor: others + dailyMaxMinor, metaDailyMinor, metaMonthlyLimitMinor: mandate?.monthlyLimitMinor ?? null });
  if (problem) throw new Refuse(`${problem} Nothing changed.`);
}

async function executeGoogleCreate(deps: CaptainDeps, a: TeamAccess, _id: string, p: CaptainProposal): Promise<Outcome> {
  const r = googleCreateArgsSchema.safeParse(p.args);
  if (!r.success) throw new Refuse("This proposal's details didn't check out. Ask Ozzy for a fresh one. Nothing changed.");
  const args = r.data;
  const conn = await googleConn(deps, a, p, args.customerId, true);
  const plan = googleBudgetPlan(args.dailyMaxMinor, p.currency);
  if (!plan.ok) throw new Refuse(`${plan.reason} Nothing changed.`);
  if (plan.dailyBudgetMinor !== args.dailyBudgetMinor) throw new Refuse("The budget on this card doesn't match its daily maximum. Ask Ozzy for a fresh one. Nothing changed.");
  await googleWithinLimits(deps, a, p, args.dailyMaxMinor);
  const req = GooglePublishSchema.safeParse({
    runId: args.runId, adIds: args.adId ? [args.adId] : [], customerId: args.customerId, campaigns: ["search"], dailyBudget: args.dailyBudgetMinor / 100, geo: args.geo, keywords: args.keywords,
    search: { headlines: args.headlines, descriptions: args.descriptions, path1: args.path1, path2: args.path2 }, finalUrl: args.finalUrl,
  });
  if (!req.success) throw new Refuse("Google wouldn't accept this ad's details. Ask Ozzy for a fresh one. Nothing changed.");
  const { jobId } = await deps.googlePublish(req.data, {
    workspaceId: a.workspace.id, userId: a.user.id, conn: { mode: conn.mode, customerId: conn.customerId!, loginCustomerId: conn.loginCustomerId, currency: conn.currency },
  }).catch(googleRefusal);
  const row = await deps.db.googlePublish.findFirst({ where: { jobId, workspaceId: a.workspace.id }, select: { id: true } });
  await googleFollowup(deps, a, p, "google_created", row?.id ?? null);
  return {
    note: "Creating your Google campaign now, paused. I'll post here when it's in Google Ads. Nothing is spent until you approve starting it.",
    receipts: { jobId, publishId: row?.id ?? null, customerId: args.customerId, dailyBudgetMinor: args.dailyBudgetMinor },
  };
}

async function googleFollowup(deps: CaptainDeps, a: TeamAccess, p: CaptainProposal, kind: "google_created" | "google_state", ref: string | null): Promise<void> {
  await deps.db.adsEvent.create({ data: { workspaceId: a.workspace.id, userId: a.user.id, name: CAPTAIN_FOLLOWUP_EVENT, props: json({ kind, sessionId: p.sessionId, ref, postedMessageId: null, at: deps.now().toISOString() } satisfies CaptainFollowup) } });
}

/** The campaign on the card, as Google shows it right now. */
async function googleCampaign(deps: CaptainDeps, a: TeamAccess, publishId: string, conn: GoogleAdsConnection): Promise<{ row: GooglePublish; live: GoogleLive }> {
  const row = await deps.db.googlePublish.findFirst({ where: { id: publishId, workspaceId: a.workspace.id, status: "published" } });
  if (!row?.campaignResource || row.customerId !== conn.customerId) throw new Refuse("I can't find that campaign in the Google Ads account you connected. Nothing changed.");
  let live: GoogleLive | null;
  try { live = await deps.googleLive(conn, row.campaignResource); } catch { throw new Refuse("I couldn't read that campaign from Google just now. Nothing changed; try again in a minute."); }
  if (!live || live.serving === "removed") throw new Refuse("Google says that campaign no longer exists. Nothing changed.");
  return { row, live };
}

async function googleSwitch(deps: CaptainDeps, a: TeamAccess, p: CaptainProposal, conn: GoogleAdsConnection, row: GooglePublish, action: "enable" | "pause"): Promise<string> {
  const job = await deps.googleActivate(row, conn, { action, userId: a.user.id }).catch(googleRefusal);
  if (job.action !== action) throw new Refuse(`Google is still ${job.action === "enable" ? "starting" : "pausing"} this campaign from your last request. Try again in a minute.`);
  await googleFollowup(deps, a, p, "google_state", job.jobId);
  return job.jobId;
}

async function executeGoogleStart(deps: CaptainDeps, a: TeamAccess, id: string, p: CaptainProposal): Promise<Outcome> {
  const args = argsOf(googleStateArgsSchema, p.args);
  if (!args.dailyMaxMinor) throw new Refuse("This card has no daily maximum. Ask Ozzy for a fresh one. Nothing changed.");
  const conn = await googleConn(deps, a, p, p.checks.customerId, true);
  const { row, live } = await googleCampaign(deps, a, args.publishId, conn);
  if (live.serving === "enabled") return { note: `"${live.name}" is already on at Google.`, receipts: { publishId: row.id } };
  // Fresh from Google: the budget the owner agreed to must still be the budget Google will use.
  if (live.sharedBudget || live.dailyBudgetMinor === null || live.dailyBudgetMinor * GOOGLE_DAILY_FLEX !== args.dailyMaxMinor) {
    throw new Refuse("This campaign's budget on Google changed since the card was made. Ask Ozzy for a fresh card. Nothing changed.");
  }
  await googleWithinLimits(deps, a, p, args.dailyMaxMinor, row.id);
  // Recorded before Google is asked, so another approval can never miss this campaign's share of the limits.
  await deps.db.adsEvent.create({ data: { workspaceId: a.workspace.id, userId: a.user.id, name: CAPTAIN_GOOGLE_MAX_EVENT,
    props: json(captainGoogleMaxSchema.parse({ v: 1, publishId: row.id, dailyMaxMinor: args.dailyMaxMinor, currency: p.currency, proposalId: id, setByUserId: a.user.id, at: deps.now().toISOString() })) } });
  const jobId = await googleSwitch(deps, a, p, conn, row, "enable");
  return { note: `Starting "${live.name}" on Google. I'll post here once Google confirms it's on.`, receipts: { publishId: row.id, jobId, dailyMaxMinor: args.dailyMaxMinor } };
}

async function executeGooglePause(deps: CaptainDeps, a: TeamAccess, _id: string, p: CaptainProposal): Promise<Outcome> {
  const { publishId } = argsOf(googleStateArgsSchema, p.args);
  const conn = await googleConn(deps, a, p, p.checks.customerId, false);
  const { row, live } = await googleCampaign(deps, a, publishId, conn);
  if (live.serving === "paused") return { note: `"${live.name}" is already paused at Google.`, receipts: { publishId: row.id } };
  const jobId = await googleSwitch(deps, a, p, conn, row, "pause");
  return { note: `Pausing "${live.name}" on Google. I'll post here once Google confirms it's off.`, receipts: { publishId: row.id, jobId } };
}

// ---------- pause (any campaign / ad set / ad in the connected account) ----------

const LEVEL_WORD: Record<LiveLevel, string> = { campaign: "Campaign", adset: "Ad set", ad: "Ad" };

async function connectedGraph(deps: CaptainDeps, a: TeamAccess, p: CaptainProposal): Promise<{ graph: GraphClient; adAccountId: string }> {
  const conn = await deps.db.metaConnection.findUnique({ where: { workspaceId: a.workspace.id }, select: { adAccountId: true } });
  if (!conn?.adAccountId) throw new Refuse("Meta isn't connected anymore. Reconnect it, then ask Ozzy again. Nothing changed.");
  if (!sameAccount(conn.adAccountId, p.adAccountId)) throw new Refuse("This card was made for a different ad account than the one connected now. Nothing changed.");
  try {
    return { graph: await deps.graph(a.workspace.id), adAccountId: conn.adAccountId };
  } catch (e) {
    throw new Refuse(e instanceof AdsHttpError ? `${e.message} Nothing changed.` : "I couldn't reach Meta just now. Nothing changed.");
  }
}

async function executePause(deps: CaptainDeps, a: TeamAccess, _id: string, p: CaptainProposal): Promise<Outcome> {
  const args = argsOf(CAPTAIN_TOOLS.propose_pause, p.args);
  const { graph, adAccountId } = await connectedGraph(deps, a, p);
  const items: Array<{ id: string; level: LiveLevel }> = [
    ...args.campaignIds.map((id) => ({ id, level: "campaign" as const })), ...args.adSetIds.map((id) => ({ id, level: "adset" as const })), ...args.adIds.map((id) => ({ id, level: "ad" as const })),
  ];
  if (!items.length) throw new Refuse("Nothing to pause on this card. Nothing changed.");
  // Every object must be in the connected account before anything is written.
  const readResults = await Promise.all(
    items.map((it) => readObject(graph, it.id, it.level).then((obj) => ({ ok: true as const, it, obj }), () => ({ ok: false as const, it }))),
  );
  const objs = [];
  for (const r of readResults) {
    if (!r.ok) throw new Refuse(`I couldn't read ${LEVEL_WORD[r.it.level].toLowerCase()} #${r.it.id} from Meta. Nothing changed.`);
    if (!sameAccount(r.obj.accountId, adAccountId)) throw new Refuse(`${LEVEL_WORD[r.it.level]} #${r.it.id} isn't in your connected ad account. Nothing changed.`);
    objs.push(r.obj);
  }
  const done: string[] = [], failed: string[] = [];
  const receipts: Record<string, string> = {};
  for (const o of objs) {
    const label = `${LEVEL_WORD[o.level].toLowerCase()} "${o.name || o.id}"`;
    if (o.status === "DELETED" || o.status === "ARCHIVED") { receipts[o.id] = o.status; continue; }
    try {
      if (o.status !== "PAUSED") await setStatus(graph, o.id, "PAUSED");
      const back = await readObject(graph, o.id, o.level);
      receipts[o.id] = back.status;
      (back.status === "PAUSED" ? done : failed).push(label);
    } catch {
      receipts[o.id] = "unknown";
      failed.push(label);
    }
  }
  if (failed.length) {
    throw new Refuse(`Meta confirmed the pause for ${done.length ? done.join(", ") : "nothing yet"}, but NOT for ${failed.join(", ")}: ${failed.length === 1 ? "it" : "they"} may still spend. Pause ${failed.length === 1 ? "it" : "them"} in Ads Manager or ask Ozzy again.`);
  }
  return { note: `Paused on Meta (read back to confirm): ${done.join(", ") || "already paused"}.`, receipts: { statuses: receipts } };
}

// ---------- turn existing ads back on, inside the owner's limits ----------

async function executeTurnOn(deps: CaptainDeps, a: TeamAccess, id: string, p: CaptainProposal): Promise<Outcome> {
  const { db } = deps;
  const ws = a.workspace;
  const args = argsOf(CAPTAIN_TOOLS.propose_turn_on, p.args);
  if (!p.adAccountId) throw new Refuse("This card has no ad account. Ask Ozzy for a fresh one. Nothing changed.");
  // Limits: the total daily max for these campaigns, next to every other Captain maximum, fits the owner's approved daily max.
  const limits = await ownerLimits(db, ws.id);
  if (!limits) throw new Refuse("You haven't approved spending limits with Ozzy yet, so nothing can spend. Ask Ozzy to propose limits first. Nothing changed.");
  if (limits.currency !== p.currency) throw new Refuse(`Your approved limits are in ${limits.currency}, but this card is in ${p.currency}. Nothing changed.`);
  if (args.dailyMaxMinor > limits.dailyMaxMinor) throw new Refuse(`${formatMoney(args.dailyMaxMinor, p.currency)} a day is above your approved daily maximum of ${formatMoney(limits.dailyMaxMinor, p.currency)}. Nothing changed.`);
  const targets = new Set(args.campaigns.map((c) => c.metaCampaignId));
  const max = await captainMaxima(db, ws.id, p.adAccountId, p.currency);
  let others = max.mandate?.dailyMaxMinor ?? 0;
  for (const [cid, r] of max.campaigns) if (!targets.has(cid)) others += r.dailyMaxMinor;
  others += await googleShare(db, ws.id, limits, others + args.dailyMaxMinor, deps.now());
  if (others + args.dailyMaxMinor > limits.dailyMaxMinor) throw new Refuse(`With what Ozzy already runs (${formatMoney(others, p.currency)} a day at most), this would go over your approved daily maximum of ${formatMoney(limits.dailyMaxMinor, p.currency)}. Nothing changed.`);
  dailyPlan(Math.floor(args.dailyMaxMinor / args.campaigns.length));
  // Only the engine's team monitor enforces the daily (and monthly) maximum: if it isn't running, nothing may turn on.
  const [teamOn, teamKilled] = await Promise.all([deps.flag(systemFlagKey(TEAM_SYSTEM_KEY)), deps.flag(TEAM_KILL_FLAG)]);
  if (!teamOn || teamKilled) {
    throw new Refuse("Ozzy's team monitor is switched off right now, so nothing would hold these ads to your daily maximum. Nothing changed.");
  }

  const { graph, adAccountId } = await connectedGraph(deps, a, p);
  let currency: string;
  try { currency = await deps.accountCurrency(ws.id, adAccountId); } catch { throw new Refuse("I couldn't read your ad account's currency from Meta. Nothing changed."); }
  if (currency !== p.currency) throw new Refuse(`Your ad account bills in ${currency}, but this card is in ${p.currency}. Nothing changed.`);
  if (!supportsTwoDecimals(currency)) throw new Refuse(`Your ad account bills in ${currency}, which Ozzy can't budget safely yet. Nothing changed.`);

  // The team that monitors the daily maximum: an existing active mandate on this account, or a new no-lead one (launchedAt set, campaignId null).
  const mandate = await db.marketingMandate.findUnique({ where: { workspaceId: ws.id } });
  if (mandate) {
    if (mandate.status !== "active") throw new Refuse(`Ozzy's team is ${mandate.status}. Turn it back on on your team page (${APP_PAGES.team.href}) first, so it can watch your daily maximum. Nothing changed.`);
    if (!sameAccount(mandate.adAccountId, adAccountId)) throw new Refuse("Ozzy's team was set up for a different ad account, so it couldn't watch these campaigns. Nothing changed.");
    if (mandate.currency !== currency) throw new Refuse(`Ozzy's team budget is in ${mandate.currency}, but the ad account bills in ${currency}. Nothing changed.`);
    // The team's monthly limit is what the monitor enforces: it must not be above the owner's approved monthly maximum.
    if (mandate.monthlyLimitMinor > limits.monthlyMaxMinor) throw new Refuse(`Ozzy's team monthly limit (${formatMoney(mandate.monthlyLimitMinor, currency)}) is above your approved monthly maximum of ${formatMoney(limits.monthlyMaxMinor, currency)}. Lower it on your team page (${APP_PAGES.team.href}) first. Nothing changed.`);
  }

  // Fresh read and plan: it must be exactly what the card showed.
  const treeResults = await Promise.all(
    args.campaigns.map((c) => readCampaignTree(graph, c.metaCampaignId).then((tree) => ({ ok: true as const, id: c.metaCampaignId, tree }), () => ({ ok: false as const, id: c.metaCampaignId }))),
  );
  const trees: CampaignTree[] = [];
  for (const r of treeResults) {
    if (!r.ok) throw new Refuse(`I couldn't read campaign #${r.id} from Meta. Nothing changed.`);
    trees.push(r.tree);
  }
  const plan = planTurnOn(trees, args.campaigns, args.dailyMaxMinor, adAccountId);
  if (!plan.ok) throw new Refuse(`${plan.reason} Nothing changed.`);
  if (turnOnFingerprint(plan) !== p.checks.fingerprint) throw new Refuse("Something changed on Meta since Ozzy prepared this card (ads, ad sets or budgets). Ask Ozzy for a fresh one. Nothing changed.");

  const now = deps.now();
  if (!mandate) {
    const conn = await db.metaConnection.findUnique({ where: { workspaceId: ws.id }, select: { pageId: true } });
    await db.marketingMandate.create({ data: {
      workspaceId: ws.id, status: "active", state: "live", monthlyLimitMinor: limits.monthlyMaxMinor, currency, zips: [], leadEmail: a.user.email,
      adAccountId, pageId: conn?.pageId ?? "", authorizedAt: now, authorizedByUserId: a.user.id, authorizationText: p.consentText, termsVersion: CAPTAIN_MONITOR_TERMS,
      // No lead campaign of its own (captain-max.ts isSalesOnlyMandate): the engine never launches one, only watches the handed-over campaigns.
      launchedAt: now, campaignId: null,
    } });
  }
  // Records first (the monitor reads them), then the hand-over, then the Meta writes.
  const delegations: string[] = [];
  for (const c of plan.campaigns) {
    await db.adsEvent.create({ data: { workspaceId: ws.id, userId: a.user.id, name: CAPTAIN_DAILY_MAX_EVENT, props: maxRecord({
      scope: "campaign", adAccountId, metaCampaignId: c.campaignId, dailyMaxMinor: c.shareMaxMinor, currency, totalCapMinor: null, proposalId: id, setByUserId: a.user.id, at: now.toISOString() }) } });
    const ceiling = c.budgets.reduce((t, b) => t + b.toMinor, 0);
    const existing = await db.marketingDelegation.findFirst({ where: { workspaceId: ws.id, metaCampaignId: c.campaignId, status: "active" }, select: { id: true } });
    if (existing) { delegations.push(existing.id); continue; }
    try {
      const v = await deps.delegate(a, { metaCampaignId: c.campaignId, dailyBudgetCeiling: ceiling / 100, keepRunningOnCancel: false, agreed: true }, {}, { consentText: p.consentText });
      delegations.push(v.id);
    } catch (e) {
      throw new Refuse(`${e instanceof AdsHttpError ? e.message : "Ozzy's team couldn't take this campaign."} Nothing was turned on.`);
    }
  }

  const written: string[] = [];
  try {
    for (const c of plan.campaigns) await applyTurnOn(graph, c, written);
  } catch {
    const safe = await pauseCampaigns(graph, plan.campaigns);
    throw new Refuse(`Meta refused part of this, so I ${safe ? "paused the campaign" + (plan.campaigns.length > 1 ? "s" : "") + " again to be safe" : "tried to pause it again but couldn't confirm: check Ads Manager now"}. ${written.length} change${written.length === 1 ? "" : "s"} were made before it stopped.`);
  }
  // Read back: every status and budget must be what the card said, else pause (fail closed).
  const readBacks = await Promise.all(
    plan.campaigns.map((c) => readCampaignTree(graph, c.campaignId).then((tree) => ({ ok: true as const, c, tree }), () => ({ ok: false as const, c }))),
  );
  const problems: string[] = [];
  for (const r of readBacks) {
    if (!r.ok) { problems.push(`couldn't read "${r.c.campaignName}" back`); continue; }
    problems.push(...verifyTurnOn(r.tree, r.c));
  }
  if (problems.length) {
    const safe = await pauseCampaigns(graph, plan.campaigns);
    throw new Refuse(`Meta didn't confirm everything (${problems.slice(0, 3).join("; ")}), so I ${safe ? "paused it again to be safe" : "tried to pause it again but couldn't confirm: check Ads Manager now"}.`);
  }
  const cur = currency;
  const list = plan.campaigns.map((c) => `"${c.campaignName}" (${c.run.ads.length} ad${c.run.ads.length === 1 ? "" : "s"}, ${c.budgets.map((b) => formatMoney(b.toMinor, cur)).join(" + ")} a day)`).join(", ");
  return {
    note: `Running now, confirmed on Meta: ${list}. Ozzy's team pauses ${plan.campaigns.length === 1 ? "it" : "a campaign"} if a day's measured spend reaches ${plan.campaigns.length === 1 ? formatMoney(args.dailyMaxMinor, cur) : "its share"} (${formatMoney(args.dailyMaxMinor, cur)} in total).`,
    receipts: { delegations, campaigns: plan.campaigns.map((c) => ({ id: c.campaignId, budgets: c.budgets.map((b) => [b.id, b.toMinor]), ads: c.run.ads.map((x) => x.id) })), monitorOnly: !mandate, flex: META_DAILY_FLEX },
  };
}

/** Pause what must not run, set budgets, then switch on ads -> ad sets -> campaign. */
async function applyTurnOn(graph: GraphClient, c: TurnOnCampaignPlan, written: string[]): Promise<void> {
  for (const x of [...c.pause.ads, ...c.pause.adSets]) { await setStatus(graph, x.id, "PAUSED"); written.push(`pause ${x.id}`); }
  for (const b of c.budgets) {
    if (b.level === "campaign") await setCampaignDailyBudget(graph, b.id, b.toMinor);
    else await setDailyBudget(graph, b.id, b.toMinor);
    written.push(`budget ${b.id}`);
  }
  for (const x of c.run.ads) { await setStatus(graph, x.id, "ACTIVE"); written.push(`on ${x.id}`); }
  for (const x of c.run.adSets) { await setStatus(graph, x.id, "ACTIVE"); written.push(`on ${x.id}`); }
  await setStatus(graph, c.campaignId, "ACTIVE");
  written.push(`on ${c.campaignId}`);
}

export function verifyTurnOn(t: CampaignTree, c: TurnOnCampaignPlan): string[] {
  const out: string[] = [];
  if (t.campaign.status !== "ACTIVE") out.push(`"${c.campaignName}" isn't on`);
  for (const b of c.budgets) {
    const got = b.level === "campaign" ? t.campaign.dailyBudgetMinor : t.adSets.find((s) => s.id === b.id)?.dailyBudgetMinor;
    if (got !== b.toMinor) out.push(`budget of "${b.name}" reads ${got ?? "unknown"} instead of ${b.toMinor}`);
  }
  if (c.budgetLevel === "adset" && (t.campaign.dailyBudgetMinor ?? 0) > 0) out.push(`"${c.campaignName}" now has a campaign budget`);
  if ((t.campaign.lifetimeBudgetMinor ?? 0) > 0) out.push(`"${c.campaignName}" has a lifetime budget`);
  const runSets = new Set(c.run.adSets.map((x) => x.id));
  const runAds = new Set(c.run.ads.map((x) => x.id));
  for (const s of t.adSets) {
    if (runSets.has(s.id) && s.status !== "ACTIVE") out.push(`ad set "${s.name}" isn't on`);
    if (!runSets.has(s.id) && s.status === "ACTIVE") out.push(`ad set "${s.name}" is on but shouldn't be`);
  }
  for (const ad of t.ads) {
    if (runAds.has(ad.id) && ad.status !== "ACTIVE") out.push(`ad "${ad.name}" isn't on`);
    if (runAds.has(ad.id) && ["DISAPPROVED", "WITH_ISSUES"].includes(ad.effectiveStatus)) out.push(`ad "${ad.name}" is ${ad.effectiveStatus.toLowerCase()}`);
    if (!runAds.has(ad.id) && ad.adSetId && runSets.has(ad.adSetId) && ad.status === "ACTIVE") out.push(`ad "${ad.name}" is on but shouldn't be`);
  }
  return out;
}

/** Fail closed: pause the campaigns again; true only when Meta confirms each is paused. */
async function pauseCampaigns(graph: GraphClient, cs: readonly TurnOnCampaignPlan[]): Promise<boolean> {
  let ok = true;
  for (const c of cs) {
    try {
      await setStatus(graph, c.campaignId, "PAUSED");
      if ((await readCampaignInfo(graph, c.campaignId)).status !== "PAUSED") ok = false;
    } catch { ok = false; }
  }
  return ok;
}

async function writeDecision(db: Db, a: TeamAccess, d: CaptainDecision, at: Date): Promise<void> {
  await db.adsEvent.create({ data: { workspaceId: a.workspace.id, userId: a.user.id, name: CAPTAIN_DECISION_EVENT, props: json(d), createdAt: at } });
}

/** POST /api/studio/captain/proposals/[id]/decision. Owner cookie only (route: requireCaptainOwner). */
export async function decideProposal(a: TeamAccess, id: string, input: unknown, d: Partial<CaptainDeps> = {}): Promise<ProposalDecisionResult> {
  const deps = { ...defaults(), ...d };
  const { db } = deps;
  if (a.role !== "owner" || a.workspace.ownerId !== a.user.id) throw new AdsHttpError(403, "owner_only", "Only the account owner can decide this.");
  const parsed = proposalDecisionInput.safeParse(input);
  if (!parsed.success) throw new AdsHttpError(400, "invalid_input", "Choose approve or decline.");
  const approve = parsed.data.decision === "approve";
  const [proposalRes, decisions, actionsOn] = await Promise.all([
    loadProposal(db, a.workspace.id, id).then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error })),
    decisionsFor(db, a.workspace.id, id).catch(() => null),
    approve ? deps.flag(CAPTAIN_ACTIONS_FLAG).catch((error: unknown) => ({ error })) : Promise.resolve(true),
  ]);
  if (!proposalRes.ok) throw proposalRes.error;
  const { p } = proposalRes.value;
  const status = proposalStatus(p, decisions ?? (await decisionsFor(db, a.workspace.id, id)), deps.now());
  if (status !== "pending") throw new AdsHttpError(409, `proposal_${status}`, status === "expired" ? "This proposal expired. Ask Ozzy for a fresh one. Nothing changed." : `This proposal was already decided (${STATUS_LINE[status].toLowerCase()}). Nothing changed.`, { status });
  if (parsed.data.consentText !== p.consentText) throw new AdsHttpError(409, "consent_mismatch", "The text you agreed to doesn't match this proposal. Read it again and confirm. Nothing changed.");
  if (approve) {
    if (typeof actionsOn === "object" && actionsOn !== null && "error" in actionsOn) throw actionsOn.error;
    if (!actionsOn) throw new AdsHttpError(409, "actions_paused", "Ozzy's campaign actions are switched off right now. Nothing changed; try again later.");
  }

  // Claim the decision once: a double click (or two tabs) can't execute twice.
  try {
    await db.marketingAction.create({ data: { workspaceId: a.workspace.id, role: "director", kind: approve ? "authorization_resolved" : "approval_declined", dedupeKey: `captain-decision:${id}`,
      summary: approve ? `You approved "${p.title}".` : `You declined "${p.title}". Nothing changed.`, evidence: { proposalId: id, action: p.action, decision: parsed.data.decision } } });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new AdsHttpError(409, "already_decided", "This proposal was already decided. Nothing changed.");
    throw e;
  }
  const at = deps.now();
  if (!approve) {
    await writeDecision(db, a, { proposalId: id, status: "declined", byUserId: a.user.id, at: at.toISOString(), note: "You declined this. Nothing changed.", receipts: {} }, at);
    return { status: "declined", note: "You declined this. Nothing changed." };
  }
  await writeDecision(db, a, { proposalId: id, status: "approved", byUserId: a.user.id, at: at.toISOString(), note: null, receipts: {} }, at);

  let final: { status: "executed" | "failed"; note: string; receipts: Record<string, unknown> };
  try {
    // Pausing only lowers spend and an ad pack is paid in credits (startRun checks the plan): neither needs the self-manage plan.
    if (p.action !== "pause" && p.action !== "google_pause" && p.action !== "ads_pack" && !canSelfManage(a.workspace)) throw new Refuse("Managing campaigns with Ozzy needs an active Ozzy Ad Department, Agency or Growth Autopilot plan. Nothing changed.");
    const run = { limits: executeLimits, delegate: executeDelegate, change: executeChange, launch: executeLaunch, ads_pack: executeAdsPack, pause: executePause, turn_on: executeTurnOn, google_create: executeGoogleCreate, google_start: executeGoogleStart, google_pause: executeGooglePause }[p.action];
    const out = await run(deps, a, id, p);
    final = { status: "executed", ...out };
  } catch (e) {
    if (!(e instanceof Refuse)) console.error("[captain] decision failed", e);
    final = { status: "failed", note: e instanceof Refuse ? e.message : "Something went wrong while doing this. Check your team page before assuming anything changed.", receipts: {} };
  }
  const done = new Date(Math.max(deps.now().getTime(), at.getTime() + 1));
  await writeDecision(db, a, { proposalId: id, status: final.status, byUserId: a.user.id, at: done.toISOString(), note: final.note.slice(0, 400), receipts: final.receipts }, done);
  const followup: CaptainFollowup = { kind: "proposal_done", sessionId: p.sessionId, ref: id, postedMessageId: null, at: done.toISOString() };
  await db.adsEvent.create({ data: { workspaceId: a.workspace.id, userId: a.user.id, name: CAPTAIN_FOLLOWUP_EVENT, props: json(followup), createdAt: done } });
  return { status: final.status, note: final.note.slice(0, 400) };
}
