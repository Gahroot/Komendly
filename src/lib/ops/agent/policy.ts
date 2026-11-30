// Ozzy Ops agent: money/reply/escalation policy, ENFORCED IN CODE (pure; engine + web import it).
// Founder decisions 30 Nov 2026: refunds only when the customer asks in writing and the guarantee covers it (30-day full
// refund of the first payment, or the first month when a team plan's ads aren't live 7 days after Meta was connected,
// for a reason on our side); goodwill credits <= 25 per customer per incident; anything else with money -> escalate.
import { GUARANTEE_DAYS } from "../../ads/billing-config";
import { selfRefundEligibility, type SelfRefundFacts } from "../../ads/self-refund-rules";
import type { BreachCause } from "../../growth/proof";

export const LIMITS = {
  maxStepsPerTask: 8,
  maxTasksPerTick: 6,
  maxLlmTasksPerDay: 80,
  maxRepliesPerDay: 30,
  maxRepliesPerCustomerPerDay: 2,
  goodwillMaxPerIncident: 25,
  goodwillMaxPerDay: 150,
  maxRefundsPerDay: 2,
  maxEscalationsPerDay: 12,
  maxCodeFixPerDay: 6,
  maxRequeuesPerTask: 10,
  /** A task the agent already passed over is looked at again only after this (new evidence re-opens it sooner). */
  retryAfterMs: 6 * 3_600_000,
} as const;

/** Internal/test addresses: never written to unless OPS_AGENT_TEST=1 (founder list, 30 Nov 2026). */
const INTERNAL_RE = /(@(?:[a-z0-9-]+\.)*(?:get)?komendly\.com$|@prestyj\.com$|^sold@nolangrout\.com$|^ngrout70@|^e2e[-+]|@resend\.dev$|@test\.komendly\.dev$|@example\.(com|org)$|^meta-reviewer)/i;
export const isInternalEmail = (email: string): boolean => INTERNAL_RE.test(email.trim().toLowerCase());
/** Machine senders: never answered (auto-replies, bounces, no-reply). */
export const isMachineSender = (email: string, subject = ""): boolean =>
  /^(no-?reply|noreply|mailer-daemon|postmaster|bounces?|notifications?)@/i.test(email.trim()) || /^(automatic reply|auto(matic)?[- ]?reply|out of (the )?office|undeliverable|delivery status notification)/i.test(subject.trim());

// ---------- message classification (code, before and regardless of the model) ----------

const LEGAL_RE = /\b(lawyer|attorney|solicitor|lawsuit|sue|suing|legal action|small claims|court|bbb|better business bureau|ftc|attorney general|consumer protection|charge ?back|dispute (the|this) charge|fraud(ulent)?|scam|report (you|this)|gdpr|data (deletion|request)|delete (all )?my data|cease and desist)\b/i;
const ANGRY_RE = /\b(fuck|shit|wtf|bullshit|ridiculous|unacceptable|disgusting|worst|rip[- ]?off|furious|pissed|outraged|joke of a|waste of (my )?money|thie(f|ves)|stealing)\b/i;
const OPTOUT_RE = /^\s*(stop|unsubscribe|remove me|take me off|opt[- ]?out)\b|\b(unsubscribe me|remove me from (your|this) (list|emails?)|stop (emailing|sending|contacting) me|don'?t (email|contact) me)\b/i;
export const REFUND_WORDS = /\b(refund|money back|reimburse|charge ?back|cancel and refund|give (me )?(my|the) money)\b/i;

export type MessageFlag = "legal" | "angry" | "opt_out" | "refund_request";
export function classifyMessage(text: string): MessageFlag[] {
  const t = text ?? "";
  const out: MessageFlag[] = [];
  if (LEGAL_RE.test(t)) out.push("legal");
  // Words only: all-caps headings and "!!!" are common in newsletters/notifications (mcpservers.org false positive).
  if (ANGRY_RE.test(t)) out.push("angry");
  if (OPTOUT_RE.test(t)) out.push("opt_out");
  if (REFUND_WORDS.test(t)) out.push("refund_request");
  return out;
}
/** Angry or legal: the agent never answers; Nolan gets it immediately. */
export const mustEscalate = (flags: readonly MessageFlag[]): boolean => flags.includes("legal") || flags.includes("angry");

// ---------- replies ----------

export interface ReplyGate {
  to: string;
  testing: boolean;
  /** When the customer last opted out (email_unsubscribed), if ever. */
  optedOutAt: Date | null;
  /** The customer message we answer. */
  customerMessageAt: Date | null;
  flags: readonly MessageFlag[];
  repliesToCustomer24h: number;
  repliesToday: number;
}
export function replyAllowed(g: ReplyGate): { ok: true } | { ok: false; reason: string } {
  const to = g.to.trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return { ok: false, reason: "no valid recipient" };
  if (isInternalEmail(to) && !g.testing) return { ok: false, reason: "internal/test address (set OPS_AGENT_TEST=1 to allow)" };
  if (isMachineSender(to)) return { ok: false, reason: "machine sender" };
  if (mustEscalate(g.flags)) return { ok: false, reason: "angry/legal message: Nolan answers" };
  if (g.flags.includes("opt_out")) return { ok: false, reason: "customer asked to stop emails" };
  if (g.optedOutAt && (!g.customerMessageAt || g.optedOutAt >= g.customerMessageAt)) return { ok: false, reason: "customer opted out after their last message" };
  if (!g.customerMessageAt) return { ok: false, reason: "no customer message to answer (the agent never starts conversations)" };
  if (g.repliesToCustomer24h >= LIMITS.maxRepliesPerCustomerPerDay) return { ok: false, reason: "per-customer reply limit (24h)" };
  if (g.repliesToday >= LIMITS.maxRepliesPerDay) return { ok: false, reason: "daily reply budget used" };
  return { ok: true };
}

// ---------- goodwill credits ----------

export interface GoodwillGate { amount: number; grantedThisIncident: number; grantedToday: number; workspaceId: string | null; paying: boolean }
export function goodwillAllowed(g: GoodwillGate): { ok: true; amount: number } | { ok: false; reason: string } {
  if (!g.workspaceId) return { ok: false, reason: "no workspace" };
  if (!Number.isInteger(g.amount) || g.amount < 1) return { ok: false, reason: "amount must be a whole number >= 1" };
  if (g.amount > LIMITS.goodwillMaxPerIncident) return { ok: false, reason: `max ${LIMITS.goodwillMaxPerIncident} credits per customer per incident` };
  if (g.grantedThisIncident > 0) return { ok: false, reason: "already granted goodwill for this incident" };
  if (g.grantedToday + g.amount > LIMITS.goodwillMaxPerDay) return { ok: false, reason: "daily goodwill budget used" };
  return { ok: true, amount: g.amount };
}
/** Ledger idempotency key (credits.ts adminAdjustCredits -> stripeRef `admin:<key>`): one grant per customer per incident. */
export const goodwillKey = (workspaceId: string, incidentKey: string): string => `ops-goodwill:${workspaceId}:${incidentKey}`.slice(0, 180);
export const goodwillNote = (incidentKey: string, why: string): string => `Ops agent goodwill (${incidentKey}): ${why}`.slice(0, 240);

// ---------- refunds ----------

/** Our-side reasons ads weren't live 7 days after Meta was connected (proof.ts BreachCause). Customer-side causes escalate. */
export const OUR_SIDE_BREACH: readonly BreachCause[] = ["partner_pending", "account_not_picked", "not_live"];
export const LIVE_GUARANTEE_DAYS = 7;

export interface RefundGate {
  /** The customer's own message (from the account owner's address). */
  customerMessage: string | null;
  customerFrom: string | null;
  accountEmail: string | null;
  /** Verbatim quote the agent cites as the written request. */
  quote: string;
  basis: "30_day" | "live_7_day";
  selfRefund: SelfRefundFacts;
  breach: { cause: BreachCause } | null;
  teamPlan: boolean;
  refundsToday: number;
}
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
export type RefundDecision = { ok: true; basis: "30_day" | "live_7_day"; invoiceId: string; amountCents: number } | { ok: false; reason: string };

export function refundAllowed(g: RefundGate): RefundDecision {
  if (!g.customerMessage || !g.customerFrom) return { ok: false, reason: "no written request from the customer" };
  if (!g.accountEmail || norm(g.customerFrom) !== norm(g.accountEmail)) return { ok: false, reason: "request not from the account owner's email" };
  const q = norm(g.quote);
  if (q.length < 6 || !norm(g.customerMessage).includes(q)) return { ok: false, reason: "quote is not verbatim from the customer's message" };
  if (!REFUND_WORDS.test(q)) return { ok: false, reason: "the quoted words don't ask for a refund" };
  if (g.refundsToday >= LIMITS.maxRefundsPerDay) return { ok: false, reason: "daily refund budget used" };
  const e = selfRefundEligibility(g.selfRefund);
  if (g.basis === "30_day") {
    if (!e.ok) return { ok: false, reason: `outside the ${GUARANTEE_DAYS}-day guarantee: ${e.reason}` };
    return { ok: true, basis: "30_day", invoiceId: e.invoiceId, amountCents: e.amountCents };
  }
  if (!g.teamPlan) return { ok: false, reason: "live-in-7-days guarantee covers team plans only" };
  if (!g.breach) return { ok: false, reason: "no live-in-7-days breach" };
  if (!OUR_SIDE_BREACH.includes(g.breach.cause)) return { ok: false, reason: `breach cause ${g.breach.cause} is on the customer's side` };
  const fp = g.selfRefund.firstPaid;
  if (!fp || fp.amountCents <= 0) return { ok: false, reason: "no first payment" };
  if (g.selfRefund.workspaceRefunds > 0 || g.selfRefund.priorSelfRefund) return { ok: false, reason: "already refunded" };
  return { ok: true, basis: "live_7_day", invoiceId: fp.invoiceId, amountCents: fp.amountCents };
}

// ---------- owner alerts: what still emails Nolan at once ----------

/** Things only a human can do (founder list): ID verification, billing on his accounts, legal, captchas, approvals/decisions. */
const HUMAN_ONLY_RE = /\b(verify (your )?identity|identity verification|id verification|government id|passport|selfie|captcha|recaptcha|2fa|two[- ]factor|security code|log ?in (required|again)|re-?authori[sz]e|reconnect (your|the) (codex|chatgpt|google|meta) login|password|legal|lawyer|attorney|lawsuit|subpoena|dmca|copyright claim|charge ?back|dispute|payment (method )?(failed|declined) on (our|your) account|card (was )?declined|invoice (is )?(overdue|past due)|billing (issue|problem) on|account (suspended|disabled|restricted|banned)|approval (needed|request)|needs? your (approval|decision|ok)|approve|decide|decision)\b/i;
export function humanOnlyAlert(subject: string, text: string): boolean {
  return HUMAN_ONLY_RE.test(`${subject}\n${text.slice(0, 4000)}`);
}

/** Pure re-route decision: flag on AND the agent is live (not dry) AND OPS_AGENT_REROUTE=1 on the engine (published in its heartbeat). */
export interface RerouteState { flagOn: boolean; heartbeatAt: Date | null; meta: { dry?: unknown; reroute?: unknown } | null; now: Date }
export const REROUTE_HEARTBEAT_MAX_MS = 20 * 60_000;
export function rerouteActive(s: RerouteState): boolean {
  if (!s.flagOn || !s.heartbeatAt || !s.meta) return false;
  if (s.now.getTime() - s.heartbeatAt.getTime() > REROUTE_HEARTBEAT_MAX_MS) return false; // agent down: alerts go back to Nolan
  return s.meta.reroute === true && s.meta.dry === false;
}

/** Owner addresses whose alert mail becomes an ops task when re-routed. */
export function isOwnerAlertAddress(to: string, env: Record<string, string | undefined>): boolean {
  const t = to.trim().toLowerCase();
  const owners = ["nolan@prestyj.com", "sold@nolangrout.com", env.ADS_ALERT_EMAIL, env.DELIVERY_ALERT_EMAIL, env.OPS_DIGEST_TO].filter(Boolean).map((x) => String(x).trim().toLowerCase());
  return owners.includes(t);
}
/** Reply-To rewrite when re-routed: replies that went to Nolan's inbox go to the agent-read mailbox. */
export function rerouteReplyTo(replyTo: string | undefined, agentMailbox: string): string | undefined {
  if (!replyTo) return replyTo;
  return /nolan@(prestyj|komendly)\.com/i.test(replyTo) ? agentMailbox : replyTo;
}

// ---------- escalation: immediate email vs the daily summary's "waiting on you" ----------

/** Only a human can do these (founder list). Everything else waits for the daily summary. */
export const HUMAN_ONLY_CATEGORIES = ["angry", "legal", "human_only", "money_outside_policy"] as const;
/** An item first seen longer ago than this is already known: summary only. */
export const NEW_ITEM_MS = 24 * 3_600_000;

export interface EscalationInput {
  category: string;
  taskKind: string;
  /** When the underlying problem was first seen (task createdAt, incident detectedAt, customer message time). */
  firstSeenAt: Date;
  /** This task key was escalated before (immediately or into the summary). */
  alreadyEscalated: boolean;
  now: Date;
}
export type EscalationMode = "immediate" | "summary";

export function escalationMode(i: EscalationInput): EscalationMode {
  if (i.alreadyEscalated) return "summary";
  if (i.category === "angry" || i.category === "legal") return "immediate";
  // A customer we told "let me check" is waiting on a decision only Nolan can make.
  const humanOnly = (HUMAN_ONLY_CATEGORIES as readonly string[]).includes(i.category) || (i.taskKind === "support" && i.category === "needs_check");
  if (!humanOnly) return "summary";
  return i.now.getTime() - i.firstSeenAt.getTime() <= NEW_ITEM_MS ? "immediate" : "summary";
}

/** QC refill: paying customers' failed ads are re-rendered with a fresh QC budget, at most this many times per ad by the agent. */
export const MAX_AGENT_REQUEUES_PER_AD = 2;

// ---------- customer mail: quiet period + one shared per-customer cooldown ----------
// Founder 30 Nov 2026: no system STARTS a conversation with a customer before 2 Dec (ET). Replies to a customer who
// wrote to us are fine. One cooldown rule for every sender (ops agent, subscriber success, lifecycle): count ALL
// AdsEvent `email_sent` rows for the person (any props.kind, founder_note included).

/** 2 Dec 2026 00:00 America/New_York. */
export const CUSTOMER_QUIET_UNTIL = new Date("2026-12-02T05:00:00Z");
export const MAIL_COOLDOWN = {
  /** Event that counts as "we emailed this person" (any props.kind). */
  event: "email_sent",
  /** Proactive mail: nothing else sent to them in this window. */
  proactiveGapMs: 72 * 3_600_000,
  /** Proactive mail: at most this many emails of any kind in 7 days (including the new one). */
  maxPer7Days: 3,
  /** Replies to their message: at most this many emails of any kind in 24 hours before the reply. */
  replyMaxPer24h: 3,
} as const;

export type MailKind = "reply" | "proactive";
export interface CooldownInput {
  kind: MailKind;
  /** createdAt of every `email_sent` AdsEvent for this customer (any kind, founder_note included). */
  sentAt: readonly Date[];
  now: Date;
}
export type CooldownResult = { ok: true } | { ok: false; reason: string; retryAt: Date | null };

/** The shared rule: may we email this customer now? */
export function mailCooldown(i: CooldownInput): CooldownResult {
  const t = i.now.getTime();
  const within = (ms: number) => i.sentAt.filter((d) => t - d.getTime() < ms && d.getTime() <= t);
  if (i.kind === "reply") {
    const day = within(86_400_000);
    if (day.length >= MAIL_COOLDOWN.replyMaxPer24h) {
      const oldest = Math.min(...day.map((d) => d.getTime()));
      return { ok: false, reason: `${day.length} emails to this customer in the last 24h`, retryAt: new Date(oldest + 86_400_000) };
    }
    return { ok: true };
  }
  if (t < CUSTOMER_QUIET_UNTIL.getTime()) return { ok: false, reason: "customer quiet period: no new conversations before 2 Dec", retryAt: CUSTOMER_QUIET_UNTIL };
  const recent = within(MAIL_COOLDOWN.proactiveGapMs);
  if (recent.length) {
    const newest = Math.max(...recent.map((d) => d.getTime()));
    return { ok: false, reason: "emailed in the last 72h", retryAt: new Date(newest + MAIL_COOLDOWN.proactiveGapMs) };
  }
  const week = within(7 * 86_400_000);
  if (week.length + 1 > MAIL_COOLDOWN.maxPer7Days) {
    const oldest = Math.min(...week.map((d) => d.getTime()));
    return { ok: false, reason: `${week.length} emails in the last 7 days`, retryAt: new Date(oldest + 7 * 86_400_000) };
  }
  return { ok: true };
}

// ---------- re-route: one decision for every mail choke point (engine createSmtpSender, web sendAdsMail) ----------

export const AGENT_REPLY_MAILBOX = "hello@getkomendly.com";
/** Reply-To values that land in Nolan's own inboxes; re-routed to the agent-read mailbox. */
const NOLAN_REPLY_RE = /\bnolan@(prestyj\.com|komendly\.com)\b/i;

export interface RouteMail { to: string; subject: string; text: string; replyTo?: string; headers?: Record<string, string> }
export type MailRoute =
  | { action: "send"; replyTo?: string }
  | { action: "task"; task: { key: string; title: string; detail: string; severity: "p2" | "p3" } };

/**
 * When re-routed (rerouteActive / engine live + OPS_AGENT_REROUTE=1): owner alert emails become ops tasks except
 * human-only ones (still emailed at once); customer mail gets Reply-To = the agent mailbox instead of Nolan's inbox.
 * The agent's own mail to Nolan carries X-Komendly-Ops and always goes through. Not active: unchanged.
 */
export function routeMail(m: RouteMail, o: { active: boolean; defaultReplyTo?: string; env: Record<string, string | undefined>; now: Date }): MailRoute {
  if (!o.active) return { action: "send", replyTo: m.replyTo };
  if (m.headers && Object.keys(m.headers).some((h) => h.toLowerCase() === "x-komendly-ops")) return { action: "send", replyTo: m.replyTo };
  if (isOwnerAlertAddress(m.to, o.env)) {
    if (humanOnlyAlert(m.subject, m.text)) return { action: "send", replyTo: m.replyTo };
    const norm = m.subject.toLowerCase().replace(/\d+/g, "#").replace(/[^a-z#]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
    return { action: "task", task: { key: `alert:${norm}:${o.now.toISOString().slice(0, 10)}`, title: m.subject.slice(0, 200), detail: m.text.slice(0, 4000), severity: /down|fail|stuck|error|incident|p1/i.test(m.subject) ? "p2" : "p3" } };
  }
  const rt = m.replyTo ?? o.defaultReplyTo;
  return { action: "send", replyTo: rt && NOLAN_REPLY_RE.test(rt) ? AGENT_REPLY_MAILBOX : m.replyTo };
}
