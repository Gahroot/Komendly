// OAuth helpers (framework-free): PKCE + Facebook Login for Business (graph mode) + MCP token refresh.
import { createHash, randomBytes } from "node:crypto";
import { DEFAULT_GRAPH_VERSION } from "./graph-publisher";
import { MetaApiError, type FetchLike, type StoredMetaToken } from "./types";

// Graph mode never asks for ads_read (ads_management already reads insights; App Review rejects unused permissions).
// Only the five permissions Meta approved on 9 Dec 2026 (core paid publishing). leads_retrieval and pages_manage_metadata were added
// here on 16 Dec as "approved", but on 21 Dec Facebook's own sign-in dialog said "Some of the permissions below have not been
// approved" for exactly those two. A Live app that asks for unapproved permissions breaks or shrinks the sign-in for customers
// with no role on the app, and stores selling online don't need them (sales campaigns). They stay available through
// REVIEW_SCOPES (flag meta_review_scopes:<workspaceId>) and META_EXTRA_SCOPES until Meta approves them.
export const GRAPH_SCOPES = ["ads_management", "business_management", "pages_show_list", "pages_read_engagement", "pages_manage_ads"];
export const MCP_SCOPES = ["ads_management", "ads_read", "business_management", "pages_show_list", "pages_manage_ads", "ads_mcp_management"];

/**
 * Extra Graph scopes from META_EXTRA_SCOPES (comma list), read per call (never at module load). Used for permissions that
 * are not yet in an approved App Review submission, e.g. the team service's ads_read, leads_retrieval and
 * pages_manage_metadata (pages_manage_metadata is what subscribePageToLeadgen needs). Only applies to the plain `scope`
 * dialog: with a Facebook Login for Business config (META_LOGIN_CONFIG_ID) the permissions are set in that config.
 */
export function metaExtraScopes(env: Record<string, string | undefined> = process.env): string[] {
  return (env.META_EXTRA_SCOPES ?? "").split(",").map((s) => s.trim().toLowerCase()).filter((s) => /^[a-z_]+$/.test(s));
}

/**
 * The two permissions in the next App Review submission (docs/meta-app-review.md section 9, without ads_read: ads_management reads
 * insights). They are asked for ONLY by a workspace that has the AdsFeatureFlag `meta_review_scopes:<workspaceId>` switched on (the
 * reviewer's), so no customer's Facebook sign-in changes while the review is open.
 */
export const REVIEW_SCOPES = ["leads_retrieval", "pages_manage_metadata"] as const;

export function graphScopes(env: Record<string, string | undefined> = process.env, extra: readonly string[] = []): string[] {
  return [...new Set([...GRAPH_SCOPES, ...metaExtraScopes(env), ...extra])];
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

export interface MetaAppConfig { appId: string; appSecret: string; redirectUri: string; graphVersion: string; loginConfigId?: string }

export function graphAuthorizeUrl(c: MetaAppConfig, state: string, verifier: string, extraScopes: readonly string[] = []): string {
  const u = new URL(`https://www.facebook.com/${c.graphVersion || DEFAULT_GRAPH_VERSION}/dialog/oauth`);
  u.searchParams.set("client_id", c.appId);
  u.searchParams.set("redirect_uri", c.redirectUri);
  u.searchParams.set("state", state);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("code_challenge", pkceChallenge(verifier));
  u.searchParams.set("code_challenge_method", "S256");
  if (c.loginConfigId) u.searchParams.set("config_id", c.loginConfigId); // Facebook Login for Business configuration
  else u.searchParams.set("scope", graphScopes(process.env, extraScopes).join(","));
  return u.toString();
}

async function tokenCall(f: FetchLike, url: URL): Promise<{ access_token: string; expires_in?: number; refresh_token?: string }> {
  const res = await f(url);
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; refresh_token?: string; error?: { message?: string } };
  if (!res.ok || !json.access_token) throw new MetaApiError(json.error?.message ?? "Meta token exchange failed", res.status);
  return { access_token: json.access_token, expires_in: json.expires_in, refresh_token: json.refresh_token };
}

/** Code -> short-lived token -> long-lived (~60 day) user token. */
export async function exchangeGraphCode(c: MetaAppConfig, code: string, verifier: string, now: number, f: FetchLike = fetch): Promise<StoredMetaToken> {
  const base = `https://graph.facebook.com/${c.graphVersion || DEFAULT_GRAPH_VERSION}/oauth/access_token`;
  const u1 = new URL(base);
  for (const [k, v] of Object.entries({ client_id: c.appId, client_secret: c.appSecret, redirect_uri: c.redirectUri, code, code_verifier: verifier })) u1.searchParams.set(k, v);
  const short = await tokenCall(f, u1);
  const u2 = new URL(base);
  for (const [k, v] of Object.entries({ grant_type: "fb_exchange_token", client_id: c.appId, client_secret: c.appSecret, fb_exchange_token: short.access_token })) u2.searchParams.set(k, v);
  const long = await tokenCall(f, u2).catch(() => short);
  return { mode: "graph", accessToken: long.access_token, expiresAt: long.expires_in ? now + long.expires_in * 1000 : undefined };
}

/** Revoke the app's grant on Meta (best effort); stored ids are deleted by the caller regardless. */
export async function revokeGraphToken(accessToken: string, graphVersion: string, f: FetchLike = fetch): Promise<boolean> {
  const u = new URL(`https://graph.facebook.com/${graphVersion || DEFAULT_GRAPH_VERSION}/me/permissions`);
  u.searchParams.set("access_token", accessToken);
  try {
    const res = await f(u, { method: "DELETE", signal: AbortSignal.timeout(5000) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Refresh an MCP OAuth token (public client, token_endpoint_auth_method=none). */
export async function refreshMcpToken(tokenEndpoint: string, clientId: string, t: StoredMetaToken, now: number, f: FetchLike = fetch): Promise<StoredMetaToken> {
  if (!t.refreshToken) throw new MetaApiError("Meta connection expired. Reconnect your Meta account.");
  const res = await f(tokenEndpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: t.refreshToken, client_id: clientId }).toString(),
  });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number };
  if (!res.ok || !json.access_token) throw new MetaApiError("Meta connection expired. Reconnect your Meta account.", res.status);
  return { mode: "mcp", accessToken: json.access_token, refreshToken: json.refresh_token ?? t.refreshToken, expiresAt: json.expires_in ? now + json.expires_in * 1000 : undefined };
}

export const META_MCP_TOKEN_ENDPOINT_FALLBACK = "https://graph.facebook.com/v27.0/oauth/access_token";
