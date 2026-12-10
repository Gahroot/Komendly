import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AdsHttpError } from "@/lib/ads/workspace";
import { systemEnabled } from "@/lib/growth/systems";
import { pageAccessToken, fetchPageLeadgenSubscription, subscribePageToLeadgen } from "@/lib/ads/leads/alert";
import { graphVersion, metaAppConfig, metaTokenKey } from "./config";
import { loadMetaToken, OAUTH_STATE_TTL_MS } from "./connection";
import { exchangeGraphCode, graphAuthorizeUrl, randomToken } from "./core/oauth";
import { encryptToken } from "./core/crypto";
import type { StoredMetaToken } from "./core/types";
import { META_LEAD_REVIEW_SCOPES, META_LEAD_REVIEW_STATE, reviewTarget } from "./review-policy";

const fetcher = (url: string, init?: RequestInit) => fetch(url, { ...init, cache: "no-store" });
const connectionFields = { pageId: true, viaPartner: true, adAccountId: true } as const;

function authorizedTarget(userId: string, workspaceId?: string) {
  const target = reviewTarget();
  if (!target || target.ownerId !== userId || (workspaceId !== undefined && target.workspaceId !== workspaceId)) {
    throw new AdsHttpError(404, "review_not_found", "Review setup isn't available.");
  }
  return target;
}

type ReviewTarget = ReturnType<typeof authorizedTarget>;

/** Read access for the one configured owner; the workspace may not be provisioned yet. */
export async function reviewWorkspace(userId: string, workspaceId?: string) {
  const target = authorizedTarget(userId, workspaceId);
  const ws = await prisma.adsWorkspace.findUnique({ where: { id: target.workspaceId }, select: { ownerId: true, suspendedAt: true } });
  if (ws && (ws.ownerId !== userId || ws.suspendedAt)) throw new AdsHttpError(404, "review_not_found", "Review setup isn't available.");
  return { target, exists: Boolean(ws) };
}

export async function requireReviewTarget(userId: string, workspaceId?: string): Promise<ReviewTarget> {
  const state = await reviewWorkspace(userId, workspaceId);
  if (!state.exists) throw new AdsHttpError(404, "review_not_found", "Review setup isn't available.");
  return state.target;
}

/** Explicit owner action; create only a new isolated workspace and never update a live one on retry. */
export async function createReviewWorkspace(userId: string): Promise<void> {
  const { target, exists } = await reviewWorkspace(userId);
  if (exists) return;
  const primary = await prisma.adsWorkspaceMember.findFirst({ where: { userId }, orderBy: { createdAt: "asc" }, select: { workspaceId: true } });
  if (!primary || primary.workspaceId === target.workspaceId) throw new AdsHttpError(409, "review_needs_primary", "Open your regular Komendly workspace first.");
  try {
    await prisma.adsWorkspace.create({ data: { id: target.workspaceId, ownerId: userId, name: "Meta lead review", studioFreeVideos: 0,
      trialUsedAt: new Date(), members: { create: { userId, role: "owner" } } } });
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
    await requireReviewTarget(userId);
  }
}

/** Reject workspaces with ads and forms already assigned to a managed campaign. The Page itself may be shared. */
export async function reviewConnection(t: ReviewTarget): Promise<boolean> {
  const [conn, conflicts, mandate, jobs] = await Promise.all([
    prisma.metaConnection.findUnique({ where: { workspaceId: t.workspaceId }, select: connectionFields }),
    prisma.marketingMandate.findFirst({ where: { pageId: t.pageId, leadFormId: t.formId }, select: { id: true } }),
    prisma.marketingMandate.findUnique({ where: { workspaceId: t.workspaceId }, select: { id: true } }),
    prisma.adJob.findFirst({ where: { workspaceId: t.workspaceId, type: { in: ["publish_meta", "activate_meta"] } }, select: { id: true } }),
  ]);
  if (conflicts || mandate || jobs || (conn && (conn.pageId !== t.pageId || conn.adAccountId !== null || conn.viaPartner))) {
    throw new AdsHttpError(409, "review_not_isolated", "Use an isolated reviewer workspace and a test form that is not used by a managed campaign. Nothing was changed.");
  }
  return Boolean(conn);
}

/** Store a Page-only connection for the normal webhook; never overwrite an ad account or a partner token. */
export async function saveReviewToken(t: ReviewTarget, token: StoredMetaToken): Promise<void> {
  const connected = await reviewConnection(t);
  // Don't persist a grant if either requested lead permission was declined or the test Page isn't accessible.
  const version = graphVersion();
  const res = await fetcher(`https://graph.facebook.com/${version}/me/permissions`, { headers: { Authorization: `Bearer ${token.accessToken}` }, signal: AbortSignal.timeout(10_000) });
  const json: { data?: Array<{ permission?: string; status?: string }> } | null = res.ok ? await res.json() : null;
  const granted = new Set((Array.isArray(json?.data) ? json.data : []).filter((p) => p.status === "granted").map((p) => p.permission));
  if (!granted.has("leads_retrieval") || !granted.has("pages_manage_metadata")) throw new AdsHttpError(409, "review_consent_missing", "Grant both lead permissions to continue.");
  await pageAccessToken(fetcher, { userToken: token.accessToken, pageId: t.pageId, graphVersion: version });
  const data = { encryptedToken: encryptToken(JSON.stringify(token), metaTokenKey()), tokenExpiresAt: token.expiresAt ? new Date(token.expiresAt) : null };
  if (connected) {
    const update = await prisma.metaConnection.updateMany({ where: { workspaceId: t.workspaceId, pageId: t.pageId, adAccountId: null, viaPartner: false }, data });
    if (update.count === 1) return;
  } else {
    try {
      await prisma.metaConnection.create({ data: { ...data, workspaceId: t.workspaceId, pageId: t.pageId } });
      return;
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
    }
  }
  throw new AdsHttpError(409, "review_connection_changed", "The review connection changed. Start again.");
}

export async function leadReviewReady(): Promise<boolean> {
  return Boolean(process.env.META_WEBHOOK_VERIFY_TOKEN && process.env.META_APP_SECRET && process.env.LIFECYCLE_EMAIL_SECRET) && (await systemEnabled(prisma, "lead_alerts"));
}

/** Reads or subscribes the one pinned Page. No advertising token, campaign API, or job queue is used here. */
export async function reviewSubscription(t: ReviewTarget, action: "read" | "subscribe"): Promise<boolean> {
  if (!(await reviewConnection(t))) throw new AdsHttpError(409, "review_not_connected", "Connect Meta for leads first.");
  if (action === "subscribe" && !(await leadReviewReady())) throw new AdsHttpError(409, "review_webhook_disabled", "Lead delivery isn't enabled. Check the webhook and lead alerts settings.");
  const token = await loadMetaToken(t.workspaceId);
  if (token.mode !== "graph") throw new AdsHttpError(409, "review_wrong_token", "Reconnect this review workspace to Meta.");
  const { appId } = metaAppConfig();
  const version = graphVersion();
  try {
    const pageToken = await pageAccessToken(fetcher, { userToken: token.accessToken, pageId: t.pageId, graphVersion: version });
    const options = { appId, pageToken, pageId: t.pageId, graphVersion: version };
    const current = await fetchPageLeadgenSubscription(fetcher, options);
    if (current.present || action === "read") return current.present;
    // Preserve any existing app-level fields on this Page, even though a test Page should have none.
    await subscribePageToLeadgen(fetcher, options, current.fields);
    if (await fetchPageLeadgenSubscription(fetcher, options).then((x) => x.present)) return true;
    throw new Error("subscription_not_confirmed");
  } catch {
    throw new AdsHttpError(502, "review_meta_subscription", "Meta didn't confirm the Page subscription. Check Page access and both lead permissions, then try again.");
  }
}

export async function startReviewConsent(t: ReviewTarget): Promise<string> {
  await reviewConnection(t);
  const config = metaAppConfig();
  const state = META_LEAD_REVIEW_STATE + randomToken();
  const verifier = randomToken(48);
  const expiresAt = new Date(Date.now() + OAUTH_STATE_TTL_MS);
  await prisma.metaOAuthState.deleteMany({ where: { workspaceId: t.workspaceId, state: { startsWith: META_LEAD_REVIEW_STATE }, expiresAt: { lt: new Date() } } });
  await prisma.metaOAuthState.create({ data: { state, workspaceId: t.workspaceId, userId: t.ownerId, mode: "graph", codeVerifier: verifier, expiresAt } });
  const url = new URL(graphAuthorizeUrl(config, state, verifier));
  url.searchParams.delete("config_id");
  url.searchParams.set("scope", META_LEAD_REVIEW_SCOPES.join(","));
  url.searchParams.set("auth_type", "rerequest");
  return url.toString();
}

export async function finishReviewConsent(o: { state: string; code: string; userId: string }): Promise<void> {
  const t = await requireReviewTarget(o.userId);
  if (!o.state.startsWith(META_LEAD_REVIEW_STATE)) throw new AdsHttpError(400, "review_bad_state", "Start the review connection again.");
  const where = { state: o.state, userId: t.ownerId, workspaceId: t.workspaceId, mode: "graph", expiresAt: { gt: new Date() } };
  const row = await prisma.metaOAuthState.findFirst({ where, select: { codeVerifier: true } });
  if (!row || (await prisma.metaOAuthState.deleteMany({ where })).count !== 1) {
    throw new AdsHttpError(400, "review_bad_state", "This sign-in link expired. Start again.");
  }
  const token = await exchangeGraphCode(metaAppConfig(), o.code, row.codeVerifier, Date.now());
  await saveReviewToken(t, token);
}

/** Recent real webhook deliveries to the pinned form, with minimal data for the private reviewer screen. */
export async function reviewDeliveries(t: ReviewTarget) {
  return prisma.metaLead.findMany({
    where: { workspaceId: t.workspaceId, pageId: t.pageId, formId: t.formId, deletedAt: null },
    orderBy: { receivedAt: "desc" }, take: 5,
    select: { leadgenId: true, receivedAt: true, notifiedAt: true },
  });
}
