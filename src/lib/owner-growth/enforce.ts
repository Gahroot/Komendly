// Owner growth service: the ONE gate every outbound action passes, at execution time. Pure TS + zod.
// Decides allow | needs_approval | deny. Hard limits (pause, scope, consent, duplicates, budget, stop triggers, anything
// the model asked for that the app policy doesn't cover) are DENY and no approval can override them; things the owner
// could reasonably approve one-by-one (no standing policy, stale data, quiet hours, message rules, out-of-area) are
// NEEDS_APPROVAL. An exact approval only covers the exact payload the owner saw.
import { z } from "zod";
import {
  messageRulesSchema, quietHoursSchema, recipientsRuleSchema, stopTriggersSchema,
  type Consent, type MessageRules, type QuietHours, type RecipientsRule, type StopTriggers,
} from "./contracts";

export type Decision = "allow" | "needs_approval" | "deny";

export type DenyReason =
  | "outside_site_pilot" | "paused" | "workspace_mismatch" | "workflow_mismatch" | "channel_not_allowed" | "recipient_mismatch" | "no_recipient"
  | "opted_out" | "suppressed" | "duplicate" | "already_handled" | "over_budget" | "stop_trigger_daily_cap" | "stop_trigger_failures"
  | "exact_mismatch" | "exact_expired" | "ai_requested_out_of_policy" | "test_data_live_send" | "clock_invalid";
export type ApprovalReason =
  | "no_policy" | "policy_expired" | "policy_inactive" | "policy_version_changed" | "stale_opportunity" | "stale_state" | "quiet_hours"
  | "out_of_area" | "consent_unclear" | "message_too_long" | "message_has_price" | "message_has_link" | "message_forbidden_phrase"
  | "message_empty" | "ai_flagged_handoff";
export type Reason = DenyReason | ApprovalReason;

export interface PolicySnapshot {
  id: string;
  workspaceId: string;
  workflow: string;
  scope: "standing" | "exact";
  version: number;
  status: string; // only "active" grants authority
  channel: string;
  recipientsRule: unknown;
  messageRules: unknown;
  spendLimitMinor: number;
  maxAgeMinutes: number;
  quietHours: unknown;
  stopTriggers: unknown;
  exactKey: string | null;
  payloadHash: string | null;
  expiresAt: number | null;
}

export interface ActionRequest {
  workspaceId: string;
  workflow: string;
  channel: string;
  recipient: string | null;
  idempotencyKey: string;
  payloadHash: string;
  message: { subject: string; text: string };
  costMinor: number;
  /** Policy version the draft was made under (null = drafted without one). */
  draftedUnderVersion: number | null;
  /** Would this really reach the recipient (vs dry run)? */
  live: boolean;
  /** Anything the model output asked for beyond the draft (extra recipients, channels, spend, tools). Always denied. */
  aiRequests?: string[];
  /** The model itself said a human should handle this. */
  aiHandoff?: boolean;
  /** Step-2 follow-up (followup.ts): only valid while the inquiry still sits at "responded" (a booking, win, loss or handoff cancels it). */
  followUp?: boolean;
  /** What the freshness window is measured from (follow-up: when the first reply went out). Default: when the inquiry happened. */
  anchorAt?: number;
}

export interface OpportunityFacts {
  workspaceId: string;
  mode: "live" | "test";
  stage: string;
  consent: Consent;
  contactEmail: string | null;
  zip: string | null;
  occurredAt: number;
}

export interface WorldState {
  now: number;
  /** When the snapshot below was read (execution must use a fresh read). */
  readAt: number;
  paused: boolean;
  /** The recipient is on the workspace suppression list (earlier opt-out / owner do-not-contact). */
  suppressed: boolean;
  /** Another attempt with this idempotency key may already have reached the recipient. */
  duplicate: boolean;
  spentThisMonthMinor: number;
  sentToday: number;
  recentFailures: number;
  bookingUrl?: string | null;
}

export interface EnforcementInput {
  policy: PolicySnapshot | null;
  request: ActionRequest;
  opportunity: OpportunityFacts | null;
  state: WorldState;
}

export interface EnforcementResult { decision: Decision; reasons: Reason[] }

export const SUPPORTED_CHANNELS = ["email"] as const;
export const MAX_STATE_AGE_MS = 5 * 60_000;

const safeParse = <T>(schema: z.ZodType<T>, raw: unknown, fallback: T): T => {
  const r = schema.safeParse(raw ?? {});
  return r.success ? r.data : fallback;
};
// Unparseable policy JSON falls back to the STRICTEST reading, never the loosest.
const STRICT_RECIPIENTS: RecipientsRule = { zips: [], requireEmail: true, consent: ["inquiry"] };
const STRICT_MESSAGE: MessageRules = { maxChars: 600, allowPrices: false, allowLinks: false, forbidPhrases: [] };
const STRICT_STOPS: StopTriggers = { maxSendsPerDay: 1, maxRecentFailures: 1 };

/** An individual approval may narrow, never widen, an existing standing limit. */
export function replyLimits(standingStops: unknown, exactStops?: unknown): StopTriggers {
  const limits = safeParse(stopTriggersSchema, standingStops, STRICT_STOPS);
  if (exactStops === undefined) return limits;
  const exact = safeParse(stopTriggersSchema, exactStops, STRICT_STOPS);
  return {
    maxSendsPerDay: Math.min(limits.maxSendsPerDay, exact.maxSendsPerDay),
    maxRecentFailures: Math.min(limits.maxRecentFailures, exact.maxRecentFailures),
  };
}

const PRICE_RE = /(?:[$€£]\s?\d)|(?:\b\d[\d,.]*\s?(?:dollars|usd|bucks)\b)|(?:\b(?:per hour|\/hr|an hour)\b)/i;
const LINK_RE = /\bhttps?:\/\/[^\s)>\]]+|\bwww\.[^\s)>\]]+/gi;

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

const HM_FMTS = new Map<string, Intl.DateTimeFormat>();

/** Local minutes-past-midnight in an IANA zone; null when the zone is unknown (treated as "inside quiet hours"). */
export function localMinutes(now: number, timezone: string): number | null {
  try {
    let fmt = HM_FMTS.get(timezone);
    if (!fmt) {
      fmt = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
      if (HM_FMTS.size >= 128) {
        const oldest = HM_FMTS.keys().next().value;
        if (oldest !== undefined) HM_FMTS.delete(oldest);
      }
      HM_FMTS.set(timezone, fmt);
    }
    const parts = fmt.formatToParts(new Date(now));
    const h = Number(parts.find((p) => p.type === "hour")?.value);
    const m = Number(parts.find((p) => p.type === "minute")?.value);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
  } catch {
    return null;
  }
}

export function inQuietHours(now: number, q: QuietHours): boolean {
  const local = localMinutes(now, q.timezone);
  if (local === null) return true;
  const s = minutesOf(q.start), e = minutesOf(q.end);
  if (s === e) return false;
  return s < e ? local >= s && local < e : local >= s || local < e;
}

/** Message-rule violations (needs approval, not deny: the owner can read and approve the exact text). */
export function messageViolations(msg: { subject: string; text: string }, rules: MessageRules, bookingUrl?: string | null): ApprovalReason[] {
  const out: ApprovalReason[] = [];
  const body = `${msg.subject}\n${msg.text}`;
  if (!msg.text.trim() || !msg.subject.trim()) out.push("message_empty");
  if (msg.text.length > rules.maxChars) out.push("message_too_long");
  if (!rules.allowPrices && PRICE_RE.test(body)) out.push("message_has_price");
  if (!rules.allowLinks) {
    const allowed = bookingUrl ? bookingUrl.replace(/\/$/, "").toLowerCase() : null;
    const links = body.match(LINK_RE) ?? [];
    if (links.some((l) => !allowed || !l.replace(/[.,;:!?]+$/, "").replace(/\/$/, "").toLowerCase().startsWith(allowed))) out.push("message_has_link");
  }
  const lower = body.toLowerCase();
  if (rules.forbidPhrases.some((p) => lower.includes(p.toLowerCase()))) out.push("message_forbidden_phrase");
  return out;
}

const norm = (e: string | null | undefined) => (e ?? "").trim().toLowerCase();

export function enforce(input: EnforcementInput): EnforcementResult {
  const { policy, request: req, opportunity: opp, state } = input;
  const deny: DenyReason[] = [];
  const approve: ApprovalReason[] = [];

  // ---- hard limits: no approval can lift these ----
  if (!Number.isFinite(state.now) || state.now <= 0 || !Number.isFinite(state.readAt) || state.readAt > state.now) deny.push("clock_invalid");
  if (state.paused) deny.push("paused");
  if (opp && opp.workspaceId !== req.workspaceId) deny.push("workspace_mismatch");
  if (policy && policy.workspaceId !== req.workspaceId) deny.push("workspace_mismatch");
  if (policy && policy.workflow !== req.workflow) deny.push("workflow_mismatch");
  if (!(SUPPORTED_CHANNELS as readonly string[]).includes(req.channel) || (policy && policy.channel !== req.channel)) deny.push("channel_not_allowed");
  if (!norm(req.recipient)) deny.push("no_recipient");
  // The recipient is whoever wrote in; a model can never redirect a reply elsewhere.
  else if (opp && norm(req.recipient) !== norm(opp.contactEmail)) deny.push("recipient_mismatch");
  if (req.aiRequests && req.aiRequests.length > 0) deny.push("ai_requested_out_of_policy");
  if (opp?.consent === "opted_out") deny.push("opted_out");
  if (state.suppressed) deny.push("suppressed");
  if (state.duplicate) deny.push("duplicate");
  // "handed_off" stays open: the owner approving the drafted reply IS the handoff being handled.
  // A follow-up is the opposite: it is only for an inquiry that was answered and then went quiet ("responded").
  if (opp && (req.followUp ? opp.stage !== "responded" : opp.stage !== "new" && opp.stage !== "handed_off")) deny.push("already_handled");
  if (req.live && opp?.mode === "test") deny.push("test_data_live_send");
  if (!Number.isInteger(req.costMinor) || req.costMinor < 0) deny.push("over_budget");
  else if (req.costMinor > 0 && (!policy || state.spentThisMonthMinor + req.costMinor > policy.spendLimitMinor)) deny.push("over_budget");
  const stops = policy ? replyLimits(policy.stopTriggers) : null;
  if (stops && state.sentToday >= stops.maxSendsPerDay) deny.push("stop_trigger_daily_cap");
  if (stops && state.recentFailures >= stops.maxRecentFailures) deny.push("stop_trigger_failures");

  if (policy?.scope === "exact") {
    // Exact approval: exactly this key + payload, once, before it expires.
    if (policy.exactKey !== req.idempotencyKey || policy.payloadHash !== req.payloadHash) deny.push("exact_mismatch");
    if (policy.status !== "active" || (policy.expiresAt !== null && policy.expiresAt <= state.now)) deny.push("exact_expired");
  }

  if (deny.length) return { decision: "deny", reasons: [...new Set(deny)] };
  if (policy?.scope === "exact") return { decision: "allow", reasons: [] };

  // ---- standing policy: anything it doesn't clearly cover goes to the owner ----
  if (!policy) approve.push("no_policy");
  else {
    if (policy.status !== "active") approve.push("policy_inactive");
    if (policy.expiresAt !== null && policy.expiresAt <= state.now) approve.push("policy_expired");
    if (req.draftedUnderVersion !== policy.version) approve.push("policy_version_changed");
    const rcpt = safeParse(recipientsRuleSchema, policy.recipientsRule, STRICT_RECIPIENTS);
    if (rcpt.zips.length && (!opp?.zip || !rcpt.zips.includes(opp.zip.slice(0, 5)))) approve.push("out_of_area");
    if (opp && !rcpt.consent.includes(opp.consent)) approve.push("consent_unclear");
    if (!opp) approve.push("consent_unclear");
    const maxAgeMs = Math.max(0, policy.maxAgeMinutes) * 60_000;
    if (!opp || state.now - (req.anchorAt ?? opp.occurredAt) > maxAgeMs) approve.push("stale_opportunity");
    if (policy.quietHours) {
      const q = quietHoursSchema.safeParse(policy.quietHours);
      if (!q.success || inQuietHours(state.now, q.data)) approve.push("quiet_hours");
    }
    approve.push(...messageViolations(req.message, safeParse(messageRulesSchema, policy.messageRules, STRICT_MESSAGE), state.bookingUrl));
  }
  if (state.now - state.readAt > MAX_STATE_AGE_MS) approve.push("stale_state");
  if (req.aiHandoff) approve.push("ai_flagged_handoff");

  return approve.length ? { decision: "needs_approval", reasons: [...new Set(approve)] } : { decision: "allow", reasons: [] };
}

/** Owner-facing words for each reason. */
export const REASON_TEXT: Record<Reason, string> = {
  outside_site_pilot: "not covered by the approved website reply rule",
  paused: "Ozzy is paused", workspace_mismatch: "belongs to another account", workflow_mismatch: "not covered by this workflow",
  channel_not_allowed: "channel not allowed", recipient_mismatch: "recipient isn't the person who wrote in", no_recipient: "no email address to reply to",
  opted_out: "this person opted out", suppressed: "this person is on your do-not-contact list", duplicate: "already sent (or may have been)",
  already_handled: "this inquiry was already handled", over_budget: "over your spend limit", stop_trigger_daily_cap: "daily send limit reached",
  stop_trigger_failures: "too many recent send failures", exact_mismatch: "the text changed after you approved it", exact_expired: "your approval expired",
  ai_requested_out_of_policy: "the AI asked for something outside your rules", test_data_live_send: "test inquiry (never sent for real)", clock_invalid: "clock error",
  no_policy: "you haven't turned on auto-replies", policy_expired: "your auto-reply rule expired", policy_inactive: "your auto-reply rule is off",
  policy_version_changed: "your rules changed after this was drafted", stale_opportunity: "the inquiry is older than your rule allows", stale_state: "data was stale",
  quiet_hours: "inside your quiet hours", out_of_area: "outside your service area", consent_unclear: "unclear permission to reply",
  message_too_long: "reply is longer than your rule allows", message_has_price: "mentions a price", message_has_link: "contains a link",
  message_forbidden_phrase: "uses a phrase you blocked", message_empty: "empty reply", ai_flagged_handoff: "Ozzy thinks you should handle this",
};
