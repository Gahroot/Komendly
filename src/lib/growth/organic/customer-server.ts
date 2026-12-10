// Customer organic content: owner-facing server functions (policy, calendar actions, pause, connection state, Meta organic connect).
// Prisma/Next side; the pure rules live in customer-contracts / customer-guard / customer-planner (copied to the engine).
// Human-only: policy changes, approve, edit, resume, connect. Pause + skip are safe from agents (they only stop things).
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AdsHttpError } from "@/lib/ads/workspace";
import { isPaidWorkspace } from "@/lib/ads/billing-gates";
import type { TeamAccess } from "@/lib/ads/team/server";
import { encryptToken, decryptToken, tokenKey } from "@/lib/ads/meta/core/crypto";
import { randomToken } from "@/lib/ads/meta/core/oauth";
import { parseBrief } from "@/lib/owner-growth/contracts";
import {
  AVAILABILITY_NOTICE, CHANNELS, ORGANIC_EVENTS, ORGANIC_FLAG, UNSUPPORTED_NOW, missingPermissions, organicScopesFor, parsePolicyInput,
  type Channel, type PermissionStatus,
} from "./customer-contracts";
import { guardCaption } from "./customer-guard";
import { allowedFacts } from "./customer-planner";

const GRAPH_DEFAULT = "v25.0";
const STATE_TTL_MS = 10 * 60_000;
const ORGANIC_MODE = "organic"; // MetaOAuthState.mode (free string): keeps the paid connect flow untouched

const graphVersion = () => process.env.META_GRAPH_VERSION || GRAPH_DEFAULT;
const key = () => tokenKey(process.env.ADS_TOKEN_KEY);
const asChannels = (a: readonly string[]): Channel[] => a.filter((c): c is Channel => (CHANNELS as readonly string[]).includes(c));

async function event(name: string, workspaceId: string, userId: string | null, props: Record<string, unknown>) {
  await prisma.adsEvent.create({ data: { name, workspaceId, userId: userId ?? undefined, props: props as Prisma.InputJsonValue } }).catch(() => undefined);
}

// ---------------------------------------------------------------------------------------------------- view
export interface OrganicItemView {
  id: string; status: string; channels: string[]; format: string; scheduledFor: string; captions: Record<string, string>; rationale: string; ideaKind: string;
  error: string | null; results: Record<string, { status?: string; postId?: string; error?: string }>; publishedAt: string | null;
  image: { adId?: string; ratio?: string; headline?: string } | null; editable: boolean;
}
export interface OrganicView {
  notice: string;
  /** Global switch (sys_customer_organic): off = the engine only logs what it would do. */
  live: boolean;
  paidPlan: boolean;
  metaConfigured: boolean;
  connection: null | {
    state: "connected" | "needs_reconnect" | "choose_page"; reason: string | null; pageName: string; igUsername: string | null; igLinked: boolean;
    grantedScopes: string[]; permissions: PermissionStatus[]; canPublish: Record<Channel, boolean>; tokenExpiresAt: string | null;
  };
  policy: { postsPerWeek: number; channels: string[]; prohibitedTopics: string[]; brandRules: string[]; review: string; autoAgreed: boolean; paused: boolean; timezone: string; postHour: number };
  scopesWeWouldRequest: string[];
  upcoming: OrganicItemView[];
  recent: OrganicItemView[];
  planNote: string | null;
  results: Array<{ channel: string; idea: string; reach: number | null; engagements: number | null; unavailable: boolean }>;
  unsupported: readonly string[];
  canDecide: boolean;
}

function itemView(i: Prisma.ContentItemGetPayload<object>): OrganicItemView {
  const refs = (i.assetRefs ?? {}) as { adId?: string; ratio?: string; headline?: string };
  return {
    id: i.id, status: i.status, channels: i.channels, format: i.format, scheduledFor: i.scheduledFor.toISOString(), captions: (i.captions ?? {}) as Record<string, string>,
    rationale: i.rationale, ideaKind: i.ideaKind, error: i.error, results: (i.results ?? {}) as OrganicItemView["results"], publishedAt: i.publishedAt?.toISOString() ?? null,
    image: refs.adId ? { adId: refs.adId, ratio: refs.ratio, headline: refs.headline } : null, editable: i.status === "approval_pending" || i.status === "draft" || i.status === "scheduled",
  };
}

export async function loadOrganicView(a: TeamAccess, canDecide = true): Promise<OrganicView> {
  const wid = a.workspace.id;
  const [flag, conn, pol, items, plan, insights] = await Promise.all([
    prisma.adsFeatureFlag.findUnique({ where: { key: ORGANIC_FLAG } }),
    prisma.organicConnection.findUnique({ where: { workspaceId: wid } }),
    prisma.organicPolicy.findUnique({ where: { workspaceId: wid } }),
    prisma.contentItem.findMany({ where: { workspaceId: wid, status: { not: "skipped" } }, orderBy: { scheduledFor: "desc" }, take: 40 }),
    prisma.contentPlan.findFirst({ where: { workspaceId: wid }, orderBy: { createdAt: "desc" } }),
    prisma.contentInsight.findMany({ where: { workspaceId: wid }, orderBy: { measuredAt: "desc" }, take: 10, include: { item: { select: { ideaKey: true } } } }),
  ]);
  const channels = asChannels(pol?.channels ?? []);
  const granted = conn?.grantedScopes ?? [];
  const igLinked = !!conn?.igUserId;
  const now = Date.now();
  const open = ["approval_pending", "draft", "scheduled", "partial"];
  return {
    notice: AVAILABILITY_NOTICE,
    live: flag?.enabled === true && process.env.ORGANIC_DRY_RUN !== "1",
    paidPlan: isPaidWorkspace(a.workspace),
    metaConfigured: !!(process.env.META_APP_ID && process.env.META_APP_SECRET && (process.env.META_ORGANIC_REDIRECT_URI || process.env.META_REDIRECT_URI)),
    connection: conn ? {
      state: conn.status === "needs_reconnect" ? "needs_reconnect" : conn.status === "choose_page" ? "choose_page" : "connected", reason: conn.statusReason, pageName: conn.pageName, igUsername: conn.igUsername, igLinked,
      grantedScopes: granted, permissions: missingPermissions(granted, { igLinked }),
      canPublish: { facebook: granted.includes("pages_manage_posts") && granted.includes("pages_read_engagement") && granted.includes("pages_show_list"), instagram: igLinked && ["instagram_basic", "instagram_content_publish", "pages_read_engagement", "pages_show_list"].every((s) => granted.includes(s)) },
      tokenExpiresAt: conn.tokenExpiresAt?.toISOString() ?? null,
    } : null,
    policy: { postsPerWeek: pol?.postsPerWeek ?? 2, channels, prohibitedTopics: pol?.prohibitedTopics ?? [], brandRules: pol?.brandRules ?? [], review: pol?.review ?? "approve_each", autoAgreed: !!pol?.autoAgreedAt, paused: pol?.paused ?? false, timezone: pol?.timezone ?? "America/New_York", postHour: pol?.postHour ?? 10 },
    scopesWeWouldRequest: organicScopesFor(channels.length ? channels : ["facebook"], true),
    upcoming: items.filter((i) => open.includes(i.status) && i.scheduledFor.getTime() > now - 24 * 3_600_000).sort((x, y) => x.scheduledFor.getTime() - y.scheduledFor.getTime()).map(itemView),
    recent: items.filter((i) => !open.includes(i.status) || i.scheduledFor.getTime() <= now - 24 * 3_600_000).slice(0, 15).map(itemView),
    planNote: plan ? `${plan.week}: ${plan.rationale}` : null,
    results: insights.map((x) => { const m = (x.metrics ?? {}) as { reach?: number | null; engagements?: number | null }; return { channel: x.channel, idea: x.item.ideaKey, reach: m.reach ?? null, engagements: m.engagements ?? null, unavailable: x.unavailable }; }),
    unsupported: UNSUPPORTED_NOW,
    canDecide,
  };
}

// ---------------------------------------------------------------------------------------------------- policy + pause
/** Human only (caller uses requireTeamAccess({human:true})). Paid plan required: organic posting is part of the growth service. */
export async function saveOrganicPolicy(a: TeamAccess, body: unknown): Promise<void> {
  const p = parsePolicyInput(body);
  if (!isPaidWorkspace(a.workspace)) throw new AdsHttpError(402, "paid_required", "Organic posting is part of a paid plan.");
  const prev = await prisma.organicPolicy.findUnique({ where: { workspaceId: a.workspace.id } });
  const auto = p.review === "auto_within_policy";
  const data = {
    postsPerWeek: p.postsPerWeek, channels: p.channels, prohibitedTopics: p.prohibitedTopics, brandRules: p.brandRules, review: p.review,
    autoAgreedAt: auto ? (prev?.autoAgreedAt ?? new Date()) : null, timezone: p.timezone, postHour: p.postHour, updatedByUserId: a.user.id,
  };
  await prisma.organicPolicy.upsert({ where: { workspaceId: a.workspace.id }, create: { workspaceId: a.workspace.id, ...data }, update: data });
  await event(ORGANIC_EVENTS.policySet, a.workspace.id, a.user.id, { channels: p.channels, review: p.review, postsPerWeek: p.postsPerWeek });
  // A stricter policy must apply to what is already queued: anything for a channel that was switched off is skipped.
  const items = await prisma.contentItem.findMany({ where: { workspaceId: a.workspace.id, status: { in: ["approval_pending", "scheduled", "draft"] } }, select: { id: true, channels: true } });
  for (const i of items) if (!i.channels.some((c) => p.channels.includes(c as Channel))) await prisma.contentItem.update({ where: { id: i.id }, data: { status: "skipped", error: "Skipped: the channel was switched off." } });
  // Moving to approve_each pulls back scheduled-but-unsent automatic items so the owner sees them again.
  if (!auto) await prisma.contentItem.updateMany({ where: { workspaceId: a.workspace.id, status: "scheduled", approvedAt: null }, data: { status: "approval_pending" } });
}

/** Pause is always allowed (also from agents); resume needs a signed-in human. */
export async function setOrganicPaused(a: TeamAccess, paused: boolean): Promise<void> {
  const wid = a.workspace.id;
  await prisma.organicPolicy.upsert({ where: { workspaceId: wid }, create: { workspaceId: wid, paused, pausedAt: paused ? new Date() : null }, update: { paused, pausedAt: paused ? new Date() : null } });
  await event(paused ? ORGANIC_EVENTS.paused : ORGANIC_EVENTS.resumed, wid, a.user.id, {});
}

// ---------------------------------------------------------------------------------------------------- calendar actions
async function factsFor(workspaceId: string) {
  const [svc, bp, pol] = await Promise.all([
    prisma.growthService.findUnique({ where: { workspaceId }, select: { brief: true } }),
    prisma.brandProfile.findFirst({ where: { workspaceId }, orderBy: { updatedAt: "desc" }, select: { name: true, facts: true } }),
    prisma.organicPolicy.findUnique({ where: { workspaceId } }),
  ]);
  const b = parseBrief(svc?.brief);
  const websiteFacts = (Array.isArray(bp?.facts) ? (bp.facts as Array<{ claim?: unknown }>) : []).map((f) => (typeof f?.claim === "string" ? f.claim : "")).filter(Boolean);
  return { facts: allowedFacts({ brief: { businessName: b.businessName || "our business", services: b.services, facts: b.facts, offer: b.offer, bookingUrl: b.bookingUrl, serviceArea: b.serviceArea }, websiteFacts }), bookingUrl: b.bookingUrl, prohibited: pol?.prohibitedTopics ?? [] };
}

/** Returns reasons ([] = ok) for captions of an item, using exactly the check the publisher repeats at send time. */
async function checkCaptions(workspaceId: string, channels: Channel[], captions: Record<string, string>, refs: { headline?: string; body?: string | null; cta?: string | null }): Promise<string[]> {
  const f = await factsFor(workspaceId);
  const ctx = { facts: [...f.facts, refs.headline ?? "", refs.body ?? "", refs.cta ?? ""].filter(Boolean), allowedUrls: f.bookingUrl ? [f.bookingUrl] : [], prohibitedTopics: f.prohibited };
  return channels.flatMap((c) => guardCaption(captions[c] ?? "", c, ctx).map((r) => `${c}: ${r}`));
}

async function ownItem(a: TeamAccess, id: unknown) {
  if (typeof id !== "string") throw new AdsHttpError(400, "bad_request", "Missing post id.");
  const item = await prisma.contentItem.findFirst({ where: { id, workspaceId: a.workspace.id } });
  if (!item) throw new AdsHttpError(404, "not_found", "Post not found.");
  return item;
}

/** approve (human): approval_pending -> scheduled. skip: any open item -> skipped. edit (human): new captions, re-checked, back to approval_pending. */
export async function organicItemAction(a: TeamAccess, id: unknown, body: { action?: unknown; captions?: unknown; scheduledFor?: unknown }): Promise<void> {
  const item = await ownItem(a, id);
  const action = body.action;
  if (action === "skip") {
    if (!["approval_pending", "draft", "scheduled", "partial", "failed"].includes(item.status)) throw new AdsHttpError(409, "not_open", "This post is already finished.");
    // A partial item keeps what already went out; only the rest is dropped (the per-channel claims stay as evidence).
    await prisma.contentItem.update({ where: { id: item.id }, data: { status: item.status === "partial" ? "published" : "skipped", error: null } });
    return;
  }
  if (action === "approve") {
    if (item.status !== "approval_pending" && item.status !== "draft") throw new AdsHttpError(409, "not_pending", "This post isn't waiting for approval.");
    const refs = (item.assetRefs ?? {}) as { headline?: string; body?: string | null; cta?: string | null };
    const bad = await checkCaptions(a.workspace.id, asChannels(item.channels), (item.captions ?? {}) as Record<string, string>, refs);
    if (bad.length) throw new AdsHttpError(422, "claims_check", `This post can't go out: ${bad[0]}. Edit it first.`);
    if (item.scheduledFor.getTime() < Date.now()) throw new AdsHttpError(409, "slot_passed", "Its time has passed. Skip it; Ozzy will plan a new one.");
    const r = await prisma.contentItem.updateMany({ where: { id: item.id, status: { in: ["approval_pending", "draft"] } }, data: { status: "scheduled", approvedAt: new Date(), approvedByUserId: a.user.id, error: null } });
    if (r.count === 0) throw new AdsHttpError(409, "not_pending", "This post changed. Reload and try again.");
    return;
  }
  if (action === "edit") {
    if (!["approval_pending", "draft", "scheduled"].includes(item.status)) throw new AdsHttpError(409, "not_editable", "This post can't be edited any more.");
    const raw = (body.captions && typeof body.captions === "object" ? body.captions : {}) as Record<string, unknown>;
    const captions: Record<string, string> = { ...((item.captions ?? {}) as Record<string, string>) };
    for (const c of asChannels(item.channels)) if (typeof raw[c] === "string") captions[c] = (raw[c] as string).trim();
    const refs = (item.assetRefs ?? {}) as { headline?: string; body?: string | null; cta?: string | null };
    const bad = await checkCaptions(a.workspace.id, asChannels(item.channels), captions, refs);
    if (bad.length) throw new AdsHttpError(422, "claims_check", `Not saved: ${bad[0]}. Only facts from your business details can go in a post.`);
    // An edit always goes back to the owner (even under auto mode): nothing publishes on an edit the owner did not approve.
    await prisma.contentItem.update({ where: { id: item.id }, data: { captions: captions as Prisma.InputJsonValue, status: "approval_pending", editedAt: new Date(), approvedAt: null, approvedByUserId: null, error: null } });
    return;
  }
  throw new AdsHttpError(400, "bad_request", "Unknown action.");
}

// ---------------------------------------------------------------------------------------------------- Meta organic connect (separate from the paid GRAPH_SCOPES flow)
export function organicRedirectUri(): string {
  if (process.env.META_ORGANIC_REDIRECT_URI) return process.env.META_ORGANIC_REDIRECT_URI;
  const base = process.env.META_REDIRECT_URI;
  if (!base) throw new AdsHttpError(503, "meta_not_configured", "Meta isn't configured yet.");
  return base.replace(/\/api\/ads\/meta\/callback\/?$/, "/api/ads/growth/organic/callback");
}

/** Authorize URL for the organic scopes of the channels the owner opted into (nothing else; paid scopes are never requested here). */
export function organicAuthorizeUrl(o: { appId: string; redirectUri: string; state: string; scopes: string[]; version: string; configId?: string; rerequest?: boolean }): string {
  const u = new URL(`https://www.facebook.com/${o.version}/dialog/oauth`);
  u.searchParams.set("client_id", o.appId);
  u.searchParams.set("redirect_uri", o.redirectUri);
  u.searchParams.set("state", o.state);
  u.searchParams.set("response_type", "code");
  if (o.configId) u.searchParams.set("config_id", o.configId);
  else u.searchParams.set("scope", o.scopes.join(","));
  if (o.rerequest) u.searchParams.set("auth_type", "rerequest"); // ask again for permissions the user declined earlier
  return u.toString();
}

export async function startOrganicConnect(a: TeamAccess): Promise<string> {
  const { META_APP_ID: appId, META_APP_SECRET: secret } = process.env;
  if (!appId || !secret) throw new AdsHttpError(503, "meta_not_configured", "Meta isn't configured yet.");
  const pol = await prisma.organicPolicy.findUnique({ where: { workspaceId: a.workspace.id }, select: { channels: true } });
  const channels = asChannels(pol?.channels ?? []);
  if (channels.length === 0) throw new AdsHttpError(409, "no_channel", "Choose Facebook and/or Instagram in your content settings first.");
  const state = randomToken();
  await prisma.metaOAuthState.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  await prisma.metaOAuthState.create({ data: { state, workspaceId: a.workspace.id, userId: a.user.id, mode: ORGANIC_MODE, codeVerifier: "-", expiresAt: new Date(Date.now() + STATE_TTL_MS) } });
  const existing = await prisma.organicConnection.findUnique({ where: { workspaceId: a.workspace.id }, select: { id: true } });
  return organicAuthorizeUrl({ appId, redirectUri: organicRedirectUri(), state, scopes: organicScopesFor(channels, true), version: graphVersion(), configId: process.env.META_ORGANIC_LOGIN_CONFIG_ID || undefined, rerequest: !!existing });
}

type FetchFn = typeof fetch;
interface GraphPage { id: string; name: string; access_token?: string; instagram_business_account?: { id: string; username?: string } }

async function graphJson<T>(f: FetchFn, url: URL): Promise<T> {
  const res = await f(url);
  const json = (await res.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!res.ok || (json as { error?: unknown }).error) throw new AdsHttpError(502, "meta_failed", `Meta said: ${(json as { error?: { message?: string } }).error?.message ?? res.status}`);
  return json;
}
const gurl = (path: string, params: Record<string, string>) => { const u = new URL(`https://graph.facebook.com/${graphVersion()}/${path}`); for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v); return u; };

/** Callback: consume state (single use, same user), exchange the code, read granted scopes, list Pages. One Page: connect it. Several: choose_page. */
export async function finishOrganicConnect(o: { state: string; code: string; userId: string; fetch?: FetchFn }): Promise<{ workspaceId: string; status: "connected" | "choose_page" }> {
  const f = o.fetch ?? fetch;
  const row = await prisma.metaOAuthState.findUnique({ where: { state: o.state } });
  if (row) await prisma.metaOAuthState.delete({ where: { state: o.state } });
  if (!row || row.mode !== ORGANIC_MODE || row.userId !== o.userId || row.expiresAt < new Date()) throw new AdsHttpError(400, "meta_bad_state", "This sign-in link expired. Please try again.");
  const { META_APP_ID: appId, META_APP_SECRET: secret } = process.env;
  if (!appId || !secret) throw new AdsHttpError(503, "meta_not_configured", "Meta isn't configured yet.");
  const short = await graphJson<{ access_token?: string }>(f, gurl("oauth/access_token", { client_id: appId, client_secret: secret, redirect_uri: organicRedirectUri(), code: o.code }));
  if (!short.access_token) throw new AdsHttpError(502, "meta_failed", "Meta sign-in failed.");
  const long = await graphJson<{ access_token?: string }>(f, gurl("oauth/access_token", { grant_type: "fb_exchange_token", client_id: appId, client_secret: secret, fb_exchange_token: short.access_token })).catch(() => short);
  const userToken = long.access_token ?? short.access_token;
  // Granted scopes are READ BACK from Meta: never assumed from what was requested (app-role-only until App Review).
  const perms = await graphJson<{ data?: Array<{ permission: string; status: string }> }>(f, gurl("me/permissions", { access_token: userToken }));
  const granted = (perms.data ?? []).filter((p) => p.status === "granted").map((p) => p.permission);
  const declined = (perms.data ?? []).filter((p) => p.status !== "granted").map((p) => p.permission);
  const pages = await listPages(f, userToken);
  if (pages.length === 0) throw new AdsHttpError(409, "no_pages", "No Facebook Page was shared. Reconnect and select the Page you want Ozzy to post to.");
  const wid = row.workspaceId;
  if (pages.length > 1) {
    await saveConnection(wid, { pageId: "", pageName: "", igUserId: null, igUsername: null, token: userToken, granted, declined, status: "choose_page", reason: "Choose which Page Ozzy posts to.", userId: o.userId });
    return { workspaceId: wid, status: "choose_page" };
  }
  await connectPage(wid, pages[0]!, userToken, granted, declined, o.userId);
  return { workspaceId: wid, status: "connected" };
}

async function listPages(f: FetchFn, userToken: string): Promise<GraphPage[]> {
  const r = await graphJson<{ data?: GraphPage[] }>(f, gurl("me/accounts", { fields: "id,name,access_token,instagram_business_account{id,username}", limit: "50", access_token: userToken }));
  return r.data ?? [];
}

async function connectPage(workspaceId: string, page: GraphPage, userToken: string, granted: string[], declined: string[], userId: string) {
  // The Page token (from a long-lived user token) does not expire; keep the user token only for the page choice.
  await saveConnection(workspaceId, { pageId: page.id, pageName: page.name, igUserId: page.instagram_business_account?.id ?? null, igUsername: page.instagram_business_account?.username ?? null, token: page.access_token ?? userToken, granted, declined, status: "connected", reason: null, userId });
}

async function saveConnection(workspaceId: string, c: { pageId: string; pageName: string; igUserId: string | null; igUsername: string | null; token: string; granted: string[]; declined: string[]; status: string; reason: string | null; userId: string }) {
  const data = { pageId: c.pageId, pageName: c.pageName, igUserId: c.igUserId, igUsername: c.igUsername, pageTokenEnc: encryptToken(c.token, key()), grantedScopes: c.granted, declinedScopes: c.declined, status: c.status, statusReason: c.reason, tokenExpiresAt: null, scopesCheckedAt: new Date(), connectedByUserId: c.userId, reconnectNoticeAt: null };
  await prisma.organicConnection.upsert({ where: { workspaceId }, create: { workspaceId, ...data }, update: data });
}

/** Pages the owner can pick from while the connection is in choose_page (re-read with the stored user token). */
export async function organicPageChoices(a: TeamAccess, f: FetchFn = fetch): Promise<Array<{ id: string; name: string; instagram: string | null }>> {
  const conn = await prisma.organicConnection.findUnique({ where: { workspaceId: a.workspace.id } });
  if (!conn || conn.status !== "choose_page") return [];
  const pages = await listPages(f, decryptToken(conn.pageTokenEnc, key()));
  return pages.map((p) => ({ id: p.id, name: p.name, instagram: p.instagram_business_account?.username ?? null }));
}
export async function chooseOrganicPage(a: TeamAccess, pageId: unknown, f: FetchFn = fetch): Promise<void> {
  const conn = await prisma.organicConnection.findUnique({ where: { workspaceId: a.workspace.id } });
  if (!conn || conn.status !== "choose_page") throw new AdsHttpError(409, "not_choosing", "No Page choice is pending.");
  if (typeof pageId !== "string") throw new AdsHttpError(400, "bad_request", "Missing Page.");
  const userToken = decryptToken(conn.pageTokenEnc, key());
  const page = (await listPages(f, userToken)).find((p) => p.id === pageId);
  if (!page) throw new AdsHttpError(404, "not_found", "That Page isn't available to this login.");
  await connectPage(a.workspace.id, page, userToken, conn.grantedScopes, conn.declinedScopes, a.user.id);
}

/** Disconnect: forget the stored token and skip anything still queued. (Revoking the grant on Meta is the user's call in Facebook settings.) */
export async function disconnectOrganic(a: TeamAccess): Promise<void> {
  await prisma.organicConnection.deleteMany({ where: { workspaceId: a.workspace.id } });
  await prisma.contentItem.updateMany({ where: { workspaceId: a.workspace.id, status: { in: ["approval_pending", "scheduled", "draft"] } }, data: { status: "skipped", error: "Skipped: Facebook/Instagram was disconnected." } });
}
