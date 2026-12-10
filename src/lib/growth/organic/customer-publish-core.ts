// Pure publish decisions for customer organic posts (no I/O): may this item go out now, may a channel be claimed or retried.
// The engine job (engine/src/jobs/organic-publish.ts) does the I/O around these. Claim-before-send: a ContentPost row (unique per
// item + channel) is created BEFORE the Graph call; "posting"/"unconfirmed" rows are never re-sent automatically.
import { MAX_ATTEMPTS, RETRY_BACKOFF_MS, STALE_CLAIM_MS, canPublish, type Channel, type PostStatus } from "./customer-contracts";

export const MISSED_SLOT_MS = 24 * 3_600_000;

export interface PublishPolicy { paused: boolean; channels: readonly Channel[] }
export interface PublishConn { status: string; grantedScopes: readonly string[]; igLinked: boolean }
export interface PublishItem { status: string; scheduledFor: Date; channels: readonly Channel[] }

/** Null = may publish now. Otherwise the reason it must wait or be dropped ("missed" = past its slot by more than a day: do not post stale content). */
export function itemBlock(i: PublishItem, p: PublishPolicy | null, c: PublishConn | null, growthPaused: boolean, now: Date): { reason: string; terminal?: boolean } | null {
  if (i.status !== "scheduled" && i.status !== "partial") return { reason: `status ${i.status}` };
  if (i.scheduledFor.getTime() > now.getTime()) return { reason: "not due yet" };
  if (now.getTime() - i.scheduledFor.getTime() > MISSED_SLOT_MS) return { reason: "missed its slot by more than a day", terminal: true };
  if (!p) return { reason: "no content policy" };
  if (p.paused) return { reason: "content paused" };
  if (growthPaused) return { reason: "Ozzy's desk is paused" };
  if (!c) return { reason: "no organic connection" };
  if (c.status !== "connected") return { reason: `connection ${c.status}` };
  return null;
}

/** Channels of the item that may be attempted: opted in, permitted by the granted scopes, linked. */
export function publishableChannels(i: PublishItem, p: PublishPolicy, c: PublishConn): { ok: Channel[]; blocked: Array<{ channel: Channel; reason: string }> } {
  const ok: Channel[] = [];
  const blocked: Array<{ channel: Channel; reason: string }> = [];
  for (const ch of i.channels) {
    if (!p.channels.includes(ch)) blocked.push({ channel: ch, reason: "channel not opted in" });
    else if (!canPublish(ch, c.grantedScopes, c.igLinked)) blocked.push({ channel: ch, reason: ch === "instagram" && !c.igLinked ? "no Instagram professional account linked to the Page" : "missing Meta permissions" });
    else ok.push(ch);
  }
  return { ok, blocked };
}

export interface PostRowLite { status: PostStatus; attempts: number; error: string | null; updatedAt: Date }
export type ClaimDecision =
  | { action: "create" }
  | { action: "retry" }
  | { action: "skip"; reason: string }
  | { action: "mark_unconfirmed" };

/** What to do for one channel given its claim row (if any). Posted/unconfirmed never retry; a failed row retries only when Meta answered with an
 *  error (not ambiguous), after a backoff and under MAX_ATTEMPTS. Auth failures wait for the reconnect and do not use attempts. */
export function claimDecision(row: PostRowLite | undefined, now: Date): ClaimDecision {
  if (!row) return { action: "create" };
  const age = now.getTime() - row.updatedAt.getTime();
  switch (row.status) {
    case "posted": return { action: "skip", reason: "already posted" };
    case "unconfirmed": return { action: "skip", reason: "may already be posted: check the Page" };
    case "posting": return age > STALE_CLAIM_MS ? { action: "mark_unconfirmed" } : { action: "skip", reason: "another run is posting it" };
    case "failed": {
      if (row.error?.startsWith("policy:")) return { action: "skip", reason: "Meta refused this content" };
      if (row.error?.startsWith("auth:")) return { action: "retry" }; // caller only reaches here while the connection is connected again
      if (row.attempts >= MAX_ATTEMPTS) return { action: "skip", reason: "retries used up" };
      const wait = RETRY_BACKOFF_MS[Math.min(row.attempts - 1, RETRY_BACKOFF_MS.length - 1)] ?? RETRY_BACKOFF_MS[0]!;
      return age >= wait ? { action: "retry" } : { action: "skip", reason: "waiting to retry" };
    }
  }
}

/** Error text stored on the claim row (prefix tells claimDecision why it failed). */
export function failureText(kind: "auth" | "policy" | "unconfirmed" | "retryable", message: string): string {
  const m = message.replace(/access_token=[^&\s]+/gi, "access_token=…").slice(0, 400);
  return kind === "auth" ? `auth: ${m}` : kind === "policy" ? `policy: ${m}` : m;
}

/** Owner-facing wording for a failure (never the raw Meta text alone). */
export function ownerErrorText(kind: "auth" | "policy" | "unconfirmed" | "retryable" | "missed", channel: Channel): string {
  const name = channel === "facebook" ? "Facebook" : "Instagram";
  if (kind === "auth") return `${name}: Komendly lost access to your account (token expired or permission removed). Reconnect to continue.`;
  if (kind === "policy") return `${name} refused this post. It will not be retried; edit it or skip it.`;
  if (kind === "unconfirmed") return `${name}: Komendly could not confirm whether this posted. Check your ${name === "Facebook" ? "Page" : "profile"} before posting it again; Komendly will not retry it.`;
  if (kind === "missed") return `${name}: this post missed its scheduled time by more than a day and was not posted.`;
  return `${name}: the post failed; Komendly will retry shortly.`;
}
