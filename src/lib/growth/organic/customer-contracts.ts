// Customer organic content (Facebook Page + Instagram): shared shapes and rules. Pure TS + zod (no Next/Prisma/Node imports):
// imported by web, engine and tests. Docs: docs/growth-ecosystem/customer-organic.md.
// HONESTY: Meta has NOT approved organic permissions for general use (pages_manage_posts, instagram_content_publish, ...).
// Until App Review they are granted only to people with a role on the Komendly Meta app. Nothing here assumes a scope: the granted
// scopes are read back from Meta after sign-in and shown to the owner exactly (missingPermissions).
import { z } from "zod";

/** AdsFeatureFlag (missing/off = DRY RUN: the engine plans nothing and publishes nothing, it only logs what it would do). Listed in EMERGENCY_FLAGS. */
export const ORGANIC_FLAG = "sys_customer_organic";
export const ORGANIC_EVENTS = {
  published: "organic_published",
  failed: "organic_publish_failed",
  needsReconnect: "organic_needs_reconnect",
  unconfirmed: "organic_unconfirmed",
  planned: "organic_planned",
  paused: "organic_paused",
  resumed: "organic_resumed",
  policySet: "organic_policy_set",
} as const;

export const CHANNELS = ["facebook", "instagram"] as const;
export type Channel = (typeof CHANNELS)[number];
/** Formats the existing publisher code really supports (src/lib/kly/social-core.ts). Carousels, Stories and text-only posts are NOT built. */
export const FORMATS = ["image", "reel"] as const;
export type Format = (typeof FORMATS)[number];
export const ITEM_STATUSES = ["draft", "approval_pending", "scheduled", "published", "failed", "partial", "skipped"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];
export const REVIEW_MODES = ["approve_each", "auto_within_policy"] as const;
export type ReviewMode = (typeof REVIEW_MODES)[number];
export const POST_STATUSES = ["posting", "posted", "failed", "unconfirmed"] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

// ---------- Meta permissions (Facebook Login flow; Pages + the Instagram professional account linked to the Page) ----------
/** Scope groups. Instagram Login (instagram_business_*) is a different flow and is NOT used here: our publisher talks to graph.facebook.com with a Page token. */
export const SCOPE_GROUPS = {
  facebook_publish: ["pages_show_list", "pages_read_engagement", "pages_manage_posts"],
  instagram_publish: ["pages_show_list", "pages_read_engagement", "instagram_basic", "instagram_content_publish"],
  facebook_insights: ["pages_read_engagement", "read_insights"],
  instagram_insights: ["instagram_basic", "instagram_manage_insights"],
} as const;
export type ScopeGroup = keyof typeof SCOPE_GROUPS;
export const SCOPE_GROUP_LABELS: Record<ScopeGroup, string> = {
  facebook_publish: "Publish to your Facebook Page",
  instagram_publish: "Publish to your Instagram account",
  facebook_insights: "Read Facebook post results",
  instagram_insights: "Read Instagram post results",
};
const uniq = (a: readonly string[]) => [...new Set(a)];

/** Scopes to request: ONLY what the opted-in channels need (never the whole candidate table). `insights` adds the read-only result scopes. */
export function organicScopesFor(channels: readonly Channel[], insights: boolean): string[] {
  const groups: ScopeGroup[] = [];
  if (channels.includes("facebook")) groups.push("facebook_publish", ...(insights ? (["facebook_insights"] as const) : []));
  if (channels.includes("instagram")) groups.push("instagram_publish", ...(insights ? (["instagram_insights"] as const) : []));
  return uniq(groups.flatMap((g) => SCOPE_GROUPS[g]));
}

export interface PermissionStatus { group: ScopeGroup; label: string; ok: boolean; missing: string[] }
/** Exactly which permissions each feature still lacks, from the scopes Meta reports as granted. */
export function missingPermissions(granted: readonly string[], opts: { igLinked: boolean }): PermissionStatus[] {
  const have = new Set(granted);
  return (Object.keys(SCOPE_GROUPS) as ScopeGroup[]).map((group) => {
    const missing = SCOPE_GROUPS[group].filter((s) => !have.has(s));
    const igNeeded = group.startsWith("instagram") && !opts.igLinked;
    return { group, label: SCOPE_GROUP_LABELS[group], ok: missing.length === 0 && !igNeeded, missing };
  });
}
/** Can this channel be published with these granted scopes (and a linked IG account for Instagram)? */
export function canPublish(channel: Channel, granted: readonly string[], igLinked: boolean): boolean {
  const have = new Set(granted);
  if (channel === "instagram" && !igLinked) return false;
  return SCOPE_GROUPS[channel === "facebook" ? "facebook_publish" : "instagram_publish"].every((s) => have.has(s));
}
export function canReadInsights(channel: Channel, granted: readonly string[]): boolean {
  const have = new Set(granted);
  return SCOPE_GROUPS[channel === "facebook" ? "facebook_insights" : "instagram_insights"].every((s) => have.has(s));
}

/** Shown to every owner, verbatim: never claim general availability. */
export const AVAILABILITY_NOTICE =
  "Organic posting to Facebook and Instagram is in limited testing. Meta has not yet approved Komendly's organic publishing permissions for general use, so it only works for people who have a role on Komendly's Meta app until Meta's review is complete. If your connection shows missing permissions, nothing will be posted for you yet.";
/** What is not built, shown in the owner UI. */
export const UNSUPPORTED_NOW: readonly string[] = [
  "Carousels (Meta supports them; Komendly has not built them yet).",
  "Stories, text-only posts and polls.",
  "Scheduling inside Meta (posts are published by Komendly at the scheduled time).",
  "Comment and message replies (a separate Meta permission review).",
  "Reels are built on the same publisher as Komendly's own Reels and have not been verified on a live customer account yet.",
  "Personal Facebook profiles and Instagram accounts that are not Professional (business or creator) accounts linked to a Page.",
];

// ---------- policy ----------
const lines = (max: number, each: number) => z.array(z.string().trim().min(2).max(each)).max(max).default([]);
export const policySchema = z.object({
  postsPerWeek: z.number().int().min(0).max(7).default(2),
  channels: z.array(z.enum(CHANNELS)).max(2).default([]),
  prohibitedTopics: lines(30, 80),
  brandRules: lines(15, 200),
  review: z.enum(REVIEW_MODES).default("approve_each"),
  /** Required to turn on auto_within_policy: the owner agrees items that pass the checks publish without their look. */
  agreed: z.boolean().optional(),
  timezone: z.string().trim().min(3).max(60).default("America/New_York"),
  postHour: z.number().int().min(6).max(21).default(10),
});
export type PolicyInput = z.infer<typeof policySchema>;
export interface Policy {
  postsPerWeek: number; channels: Channel[]; prohibitedTopics: string[]; brandRules: string[]; review: ReviewMode; autoAgreed: boolean; paused: boolean; timezone: string; postHour: number;
}
export const DEFAULT_POLICY: Policy = { postsPerWeek: 2, channels: [], prohibitedTopics: [], brandRules: [], review: "approve_each", autoAgreed: false, paused: false, timezone: "America/New_York", postHour: 10 };

export function isValidTimezone(tz: string): boolean {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

/** Parse + validate an owner policy submission. Throws a plain-language Error. auto_within_policy needs the explicit agreement. */
export function parsePolicyInput(raw: unknown): PolicyInput {
  const r = policySchema.safeParse(raw ?? {});
  if (!r.success) throw new Error(r.error.issues[0] ? `${r.error.issues[0].path.join(".") || "policy"}: ${r.error.issues[0].message}` : "Invalid content policy.");
  if (!isValidTimezone(r.data.timezone)) throw new Error("timezone: not a valid IANA time zone.");
  if (r.data.review === "auto_within_policy" && r.data.agreed !== true) throw new Error("Posting without your approval needs your explicit agreement.");
  return r.data;
}

// ---------- idempotency + status ----------
/** Same workspace + idea + local day = same key: replanning can never create a second copy. */
export function itemIdempotencyKey(workspaceId: string, ideaKey: string, day: string): string {
  return `organic:${workspaceId}:${ideaKey}:${day}`;
}

export interface ChannelResult { status: PostStatus; postId?: string; error?: string }
/** Roll the per-channel claims up to the item status. A channel with no claim yet is "still to do". */
export function rollupStatus(channels: readonly Channel[], results: Partial<Record<Channel, ChannelResult>>): ItemStatus {
  const rs = channels.map((c) => results[c]);
  const posted = rs.filter((r) => r?.status === "posted").length;
  const failed = rs.filter((r) => r && (r.status === "failed" || r.status === "unconfirmed")).length;
  if (posted === channels.length && channels.length > 0) return "published";
  if (posted > 0 && failed > 0) return "partial";
  if (posted > 0) return "partial"; // some channels still pending: do not call it published
  if (failed > 0 && failed === channels.length) return "failed";
  return "scheduled";
}

// ---------- Meta error classification ----------
const AUTH = /OAuthException|invalid.*token|token.*(expired|invalid)|session has expired|\(#?(190|102)\)|\bcode (190|102)\b|has not authorized|permission(s)? (denied|error)|\(#(10|200|283)\)|\bcode (10|200|283)\b|requires.*permission|user.*not.*(admin|role)/i;
const POLICY = /policy|spam|restricted|violat|blocked|disabled|suspended|community standards|\bcode 368\b/i; // rate limits (codes 4/17/32/613) stay retryable
const AMBIGUOUS = /no (post|media|video) id|fetch failed|network|timed? ?out|timeout|aborted|ECONN|socket|ETIMEDOUT/i;
export type PublishFailure = "auth" | "policy" | "unconfirmed" | "retryable";
/** auth = token/permission (set needs_reconnect, safe to retry after reconnect); policy = Meta refused the content (terminal);
 * unconfirmed = we cannot tell whether it posted (NEVER retried); retryable = Meta answered with an error, nothing was posted. */
export function classifyFailure(message: string): PublishFailure {
  if (AMBIGUOUS.test(message)) return "unconfirmed";
  if (AUTH.test(message)) return "auth";
  if (POLICY.test(message)) return "policy";
  return "retryable";
}
export const MAX_ATTEMPTS = 3;
export const RETRY_BACKOFF_MS = [15 * 60_000, 60 * 60_000];
export const STALE_CLAIM_MS = 30 * 60_000;
