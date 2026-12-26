// Ozzy Ops agent: one LLM tool loop per ops_task (gpt-6.2-sol on the Codex subscription). The model only PROPOSES
// tool calls; every policy (money limits, refund window, reply gates, copy rules, verifier) is enforced here in code.
// Dry mode (OPS_AGENT_DRY, default ON): read-only tools run for real; every action is decided and recorded in full
// (drafted replies included) but nothing is sent, requeued, credited, refunded or filed.
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  CODE_AREAS, CodeFixTaskSchema, OPS_ACTION_EVENT, OPS_AGENT_MODEL, OPS_AGENT_RUN_EVENT, OPS_MAIL_HEADER, OPS_TASK_EVENT, NOLAN_EMAIL, AGENT_MAILBOX, SEVERITIES,
  type ActionRecord, type AgentRunProps, type AgentTask, type ReplyVerdict, type RunStatus,
} from "../../../src/lib/ops/agent/contract";
import { customerFacts, factsText, productFacts, type Fact } from "../../../src/lib/ops/agent/facts";
import { classifyMessage, escalationMode, goodwillAllowed, MAIL_COOLDOWN, mailCooldown, goodwillKey, LIMITS, LIVE_GUARANTEE_DAYS, mustEscalate, refundAllowed, replyAllowed, type MessageFlag } from "../../../src/lib/ops/agent/policy";
import { kbAnswer } from "../../../src/lib/ops/kb";
import { codeFixStale, errorSignature, idsIn, incidentHumanOnly } from "../../../src/lib/ops/agent/freshness";
import { currentBuild } from "./build";
import { guaranteeBreach, partnerAccountPicked, partnerRequestedAt } from "../../../src/lib/growth/proof";
import { withHome } from "../../../src/lib/ads/client-workspaces";
import { TEAM_PLAN_KEYS } from "../../../src/lib/ads/billing-config";
import { WRITING_RULES } from "../../../src/lib/writing-style";
import type { Db } from "../db";
import type { SendMail } from "../lifecycle/mail";
import { errMsg, log } from "../log";
import { structured } from "../providers/structured";
import type { AIProvider, UsageMeter } from "../providers/types";
import { enqueue, priorityFor } from "../queue/queue";
import { CHECK_RE, checkedReply } from "./reply";
import { customerState, emailHistory, runDetail } from "./state";

const DAY = 86_400_000;
const o = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export const TOOLS = [
  "lookup_customer", "lookup_run", "lookup_emails", "search_kb",
  "requeue_ad", "grant_goodwill", "request_refund", "reply_customer", "file_code_fix", "escalate", "resolve",
] as const;

const StepSchema = z.object({
  why: z.string().max(400),
  tool: z.enum(TOOLS),
  args: z.object({
    email: z.string().max(200).optional(), workspaceId: z.string().max(60).optional(), runId: z.string().max(60).optional(), adId: z.string().max(60).optional(),
    question: z.string().max(500).optional(), reason: z.string().max(500).optional(),
    amount: z.number().optional(), basis: z.enum(["30_day", "live_7_day"]).optional(), quote: z.string().max(500).optional(),
    body: z.string().max(2000).optional(),
    key: z.string().max(200).optional(), title: z.string().max(200).optional(), detail: z.string().max(4000).optional(),
    area: z.enum(CODE_AREAS).optional(), severity: z.enum(SEVERITIES).optional(),
    category: z.enum(["angry", "legal", "money_outside_policy", "human_only", "unusual", "needs_check", "bug_no_fix"]).optional(),
    status: z.enum(["resolved", "waiting_customer", "no_action"]).optional(), summary: z.string().max(600).optional(),
  }),
});
type Step = z.infer<typeof StepSchema>;

const SYSTEM = `You are Ozzy Ops, Komendly's support and operations agent. Komendly makes ads from a business's website (web app + workers).
You handle one task at a time with tools. Each turn, return ONE tool call as JSON {why, tool, args}.

TOOLS
- lookup_customer {email?|workspaceId?}: account, plan, purchases, runs, refunds, opt-out, recent emails.
- lookup_run {runId}: a run's ads with each ad's CURRENT blocker (newest jobs + QC report), plus open/failed jobs.
- lookup_emails {email}: the conversation history with this person.
- search_kb {question}: the support knowledge base answer.
- requeue_ad {adId, reason}: re-render one ad of this customer that failed or lost its files (free).
- grant_goodwill {amount, reason}: goodwill credits, max 25 for this incident, only when we caused real trouble.
- request_refund {basis: "30_day"|"live_7_day", quote}: ONLY if the customer asked for a refund in writing; quote their exact words.
- reply_customer {body}: email the customer (body only: greeting to last sentence; the signature is added). Only for support tasks with a customer message.
- file_code_fix {key, title, detail, area, severity}: a real bug in our code for the coding agent (evidence: ids, errors). Never for one-off infra blips.
- escalate {category, reason}: only for things a human must do. category: human_only (ID verification, captchas, billing on Nolan's accounts, blocklist delistings, decisions), money_outside_policy, legal, angry, needs_check (we told a customer we'd check), unusual, bug_no_fix. Code decides whether Nolan gets an email now or sees it in his daily summary; known items are never re-sent.
- resolve {status: resolved|waiting_customer|no_action, summary}: finish the task. Always end with resolve or escalate.

HARD RULES (code enforces them; a blocked action wastes a step)
- Customer emails say ONLY what the FACTS support. Every sentence about the product, offer, prices, credits, refunds, timelines or this account must match a FACTS line. Actions you did count only after the tool succeeded.
- If you are not sure we can do something, the reply says you will check and come back, and you escalate with category needs_check. Never guess or promise.
- Never promise leads, sales, results or ROI. Never say one-click publishing to Meta. Do-it-yourself plans (Ad Department, Starter, Agency, the $9 unlock) are NOT published to Meta by us. Never say "unlimited". Never invent results or other customers' stories. Never say email verification is needed. Email only: no calls or texts. You are Komendly's support team (Ozzy), never Nolan.
- Angry or legal messages: escalate, do not reply. Opt-outs: no reply, resolve.
- Money: refunds only under the guarantee and only when asked in writing; goodwill <= 25 credits once per incident. Anything else with money: escalate.
- Messages that are not from customers (partnership pitches, vendors, notifications): no reply; resolve no_action or escalate unusual if Nolan should see it.
- FRESHNESS: judge only the CURRENT state. Old dead jobs whose newest attempt succeeded are history, not bugs. File a code_fix only for an error that is still happening now (code refuses stale ones).
- Paying customers' ads that failed QC or failed to render are re-rendered automatically with a fresh QC budget (QC refill); you need not requeue those.
- Incidents: if the signal no longer shows, resolve. Something only Nolan can fix (e.g. a domain blocklist delisting) -> escalate human_only once; do not repeat it.
- Delivery/incident tasks: look things up, requeue failed ads of paying customers when it helps, file_code_fix for a repeating code error that still happens, and resolve. Do not email the customer about it unless they wrote to us.
Max ${LIMITS.maxStepsPerTask} steps.

${WRITING_RULES}`;

export interface AgentDeps {
  db: Db;
  provider: AIProvider;
  send: SendMail;
  dry: boolean;
  env: NodeJS.ProcessEnv;
  now: Date;
}

interface Ctx {
  d: AgentDeps;
  task: AgentTask;
  facts: Fact[];
  flags: MessageFlag[];
  actions: ActionRecord[];
  done: string[];
  reply: AgentRunProps["reply"];
  escalation: AgentRunProps["escalation"];
  usage: UsageMeter[];
  requeues: number;
  /** When the underlying problem was first seen (immediate escalation only for NEW human-only items). */
  seenAt: Date;
}

function firstSeen(t: AgentTask, createdAt: Date): Date {
  const cands = [t.refs.detectedAt, t.refs.receivedAt].filter(Boolean).map((x) => new Date(x!)).filter((x) => !Number.isNaN(x.getTime()));
  return cands.length ? new Date(Math.min(createdAt.getTime(), ...cands.map((x) => x.getTime()))) : createdAt;
}

async function countToday(db: Db, now: Date, where: Prisma.AdsEventWhereInput): Promise<number> {
  return db.adsEvent.count({ where: { ...where, createdAt: { gte: new Date(now.getTime() - DAY) } } });
}
const actionWhere = (tool: string, dry: boolean): Prisma.AdsEventWhereInput => ({ name: OPS_ACTION_EVENT, AND: [{ props: { path: ["tool"], equals: tool } }, { props: { path: ["ok"], equals: true } }, { props: { path: ["dry"], equals: dry } }] });

async function record(c: Ctx, tool: string, args: Record<string, unknown>, r: { ok: boolean; blocked?: string | null; result: string; dryAction?: boolean }): Promise<string> {
  const rec: ActionRecord = { tool, args, ok: r.ok, dry: Boolean(r.dryAction), blocked: r.blocked ?? null, result: r.result.slice(0, 4000) };
  c.actions.push(rec);
  await c.d.db.adsEvent.create({ data: { name: OPS_ACTION_EVENT, workspaceId: c.task.workspaceId, userId: c.task.userId, props: { key: c.task.key, ...rec } as unknown as Prisma.InputJsonValue } });
  return r.blocked ? `BLOCKED by policy: ${r.blocked}` : r.result;
}

const isCustomerTask = (t: AgentTask) => t.kind === "support" && Boolean(t.email);

async function sendEscalation(c: Ctx, category: string, reason: string): Promise<string> {
  // System incidents (stuck queue, failing loop...) are ours to fix: recovery + code_fix, never Nolan.
  if (c.task.kind === "incident" && !incidentHumanOnly(c.task.refs.incidentType ?? "")) {
    return record(c, "escalate", { category, reason }, { ok: false, blocked: `a ${c.task.refs.incidentType || "system"} incident is not human-only: check the live state, file_code_fix if it still happens, then resolve`, result: "" });
  }
  c.escalation = { category, reason };
  const already = await c.d.db.adsEvent.count({ where: { ...actionWhere("escalate", c.d.dry), props: { path: ["key"], equals: c.task.key } } });
  const mode = escalationMode({ category, taskKind: c.task.kind, firstSeenAt: c.seenAt, alreadyEscalated: already > 0, now: c.d.now });
  if (mode === "summary") return record(c, "escalate", { category, reason, mode }, { ok: true, result: already ? "already known: stays on the daily summary's waiting list (no email)" : "added to the daily summary's waiting list (no immediate email)" });
  const budget = await c.d.db.adsEvent.count({ where: { ...actionWhere("escalate", c.d.dry), createdAt: { gte: new Date(c.d.now.getTime() - 86_400_000) }, props: { path: ["args", "mode"], equals: "immediate" } } });
  if (budget >= LIMITS.maxEscalationsPerDay) return record(c, "escalate", { category, reason, mode: "summary" }, { ok: true, result: "daily immediate-email budget used: on the daily summary instead" });
  const draft = c.reply ? `\n\nDrafted reply (${c.reply.sent ? "sent" : "NOT sent"}):\n${c.reply.text}` : "";
  const text = [`Ops agent needs you (${category}): ${c.task.title}`, "", reason, "", `Task ${c.task.key} (${c.task.kind})${c.task.email ? ` from ${c.task.email}` : ""}`, "", c.task.detail.slice(0, 1500), draft, "", "Admin: https://www.komendly.com/admin/ads/support"].join("\n");
  if (c.d.dry) return record(c, "escalate", { category, reason, mode, email: text }, { ok: true, dryAction: true, result: "DRY: would email Nolan now" });
  await c.d.send({ to: NOLAN_EMAIL, subject: `[Ozzy Ops] ${category}: ${c.task.title}`.slice(0, 160), text, html: "", headers: { [OPS_MAIL_HEADER]: "escalation" } });
  return record(c, "escalate", { category, reason, mode }, { ok: true, result: "emailed Nolan" });
}

async function doReply(c: Ctx, body: string): Promise<string> {
  if (!isCustomerTask(c.task)) return record(c, "reply_customer", { body }, { ok: false, blocked: "only support tasks with a customer message get replies", result: "" });
  if (c.reply) return record(c, "reply_customer", { body }, { ok: false, blocked: "one reply per task", result: "" });
  const to = c.task.email!;
  const customer = await c.d.db.user.findFirst({ where: { email: { equals: to, mode: "insensitive" } }, select: { id: true } });
  const optOut = customer ? await c.d.db.adsEvent.findFirst({ where: { userId: customer.id, name: "email_unsubscribed" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }) : null;
  const toCustomer = await c.d.db.adsEvent.count({ where: { ...actionWhere("reply_customer", c.d.dry), createdAt: { gte: new Date(c.d.now.getTime() - DAY) }, props: { path: ["args", "to"], equals: to } } });
  const gate = replyAllowed({
    to, testing: c.d.env.OPS_AGENT_TEST === "1", optedOutAt: optOut?.createdAt ?? null,
    customerMessageAt: c.task.refs.receivedAt ? new Date(c.task.refs.receivedAt) : null, flags: c.flags,
    repliesToCustomer24h: toCustomer, repliesToday: await countToday(c.d.db, c.d.now, actionWhere("reply_customer", c.d.dry)),
  });
  if (!gate.ok) return record(c, "reply_customer", { to, body }, { ok: false, blocked: gate.reason, result: "" });
  // Shared cooldown (policy.mailCooldown): every email_sent to this person counts, founder notes included. The agent
  // only ever answers a customer's message (kind "reply"); it never starts a conversation (quiet period applies to that).
  const sent = customer ? await c.d.db.adsEvent.findMany({ where: { userId: customer.id, name: MAIL_COOLDOWN.event, createdAt: { gte: new Date(c.d.now.getTime() - 7 * DAY) } }, select: { createdAt: true } }) : [];
  const cool = mailCooldown({ kind: "reply", sentAt: sent.map((x) => x.createdAt), now: c.d.now });
  if (!cool.ok) return record(c, "reply_customer", { to, body }, { ok: false, blocked: `mail cooldown: ${cool.reason}`, result: "" });
  const out = await checkedReply(c.d.provider, body, c.facts, c.done, c.usage);
  const subject = /^re:/i.test(c.task.title) ? c.task.title : `Re: ${c.task.title}`;
  c.reply = { to, subject, text: out.text, sent: false, verdicts: out.verdicts as ReplyVerdict[] };
  if (!out.ok) {
    await record(c, "reply_customer", { to, subject, body: out.text, verdicts: out.verdicts }, { ok: false, blocked: `failed verification after rewrite: ${out.problems.join("; ").slice(0, 600)}`, result: "" });
    return sendEscalation(c, "needs_check", `My reply failed fact-checking, so I did not send it: ${out.problems.join("; ").slice(0, 800)}`).then((r) => `Reply NOT sent (failed verification). Escalated: ${r}`);
  }
  const needsCheck = CHECK_RE.test(out.text);
  if (c.d.dry) {
    const r = await record(c, "reply_customer", { to, subject, body: out.text, verdicts: out.verdicts }, { ok: true, dryAction: true, result: "DRY: reply drafted and verified, not sent" });
    if (needsCheck && !c.escalation) await sendEscalation(c, "needs_check", "The reply says we will check: please confirm what we can do.");
    return r;
  }
  const box = [c.task.refs.mailbox, c.task.refs.to].map((x) => (x ?? "").replace(/^\[?"?|"?\]?$/g, "").trim()).find((x) => /@(get)?komendly\.com$/i.test(x));
  const fromBox = box ?? AGENT_MAILBOX;
  const headers: Record<string, string> = { [OPS_MAIL_HEADER]: "reply" };
  if (c.task.refs.inReplyTo) { headers["In-Reply-To"] = c.task.refs.inReplyTo; headers.References = c.task.refs.inReplyTo; }
  await c.d.send({ to, from: `Ozzy from Komendly <${fromBox}>`, replyTo: AGENT_MAILBOX, subject, text: out.text, html: "", headers });
  c.reply.sent = true;
  // Count it in the shared per-customer cooldown like every other email.
  if (customer) await c.d.db.adsEvent.create({ data: { name: MAIL_COOLDOWN.event, userId: customer.id, workspaceId: c.task.workspaceId, props: { kind: "ops_reply", source: "ops-agent", subject, key: c.task.key } } });
  const r = await record(c, "reply_customer", { to, subject, body: out.text, verdicts: out.verdicts }, { ok: true, result: "sent" });
  if (needsCheck && !c.escalation) await sendEscalation(c, "needs_check", "The reply says we will check: please confirm what we can do.");
  return r;
}

async function doRefund(c: Ctx, basis: "30_day" | "live_7_day", quote: string): Promise<string> {
  const args = { basis, quote };
  if (!c.task.workspaceId && !c.task.email) return record(c, "request_refund", args, { ok: false, blocked: "no customer", result: "" });
  const st = await customerState(c.d.db, { email: c.task.email, userId: c.task.userId, workspaceId: c.task.workspaceId });
  const wsId = st?.workspaceId;
  if (!st || !wsId) return record(c, "request_refund", args, { ok: false, blocked: "no workspace", result: "" });
  const rawWs = await c.d.db.adsWorkspace.findUnique({ where: { id: wsId }, select: { id: true, parentWorkspaceId: true, adsPlan: true, stripeSubscriptionId: true, subscriptionStatus: true, ownerId: true } });
  const ws = rawWs ? await withHome(c.d.db, rawWs) : null;
  const payerId = ws?.parentWorkspaceId ?? wsId;
  const [owner, first] = await Promise.all([
    ws ? c.d.db.user.findUnique({ where: { id: ws.ownerId }, select: { email: true } }) : null,
    c.d.db.adsEvent.findFirst({ where: { name: "paid_converted", workspaceId: payerId }, orderBy: { createdAt: "asc" }, select: { props: true, createdAt: true } }),
  ]);
  const fp = o(first?.props);
  const [workspaceRefunds, priorSelf, conn, mandate, partnerReq, hired] = await Promise.all([
    c.d.db.adsRefund.count({ where: { workspaceId: payerId } }),
    c.d.db.adsEvent.count({ where: { name: "self_refund", OR: [{ userId: ws?.ownerId }, { props: { path: ["email"], equals: (owner?.email ?? "").toLowerCase() } }] } }),
    c.d.db.metaConnection.findUnique({ where: { workspaceId: wsId }, select: { createdAt: true, viaPartner: true, adAccountId: true, pageId: true } }),
    c.d.db.marketingMandate.findUnique({ where: { workspaceId: wsId }, select: { authorizedAt: true, launchedAt: true } }).catch(() => null),
    c.d.db.adsEvent.findMany({ where: { workspaceId: wsId, name: "partner_access_requested" }, select: { props: true, createdAt: true } }),
    c.d.db.adsEvent.findFirst({ where: { workspaceId: wsId, name: "team_hired" }, orderBy: { createdAt: "asc" }, select: { createdAt: true } }),
  ]);
  const breach = guaranteeBreach({ metaAt: conn?.createdAt ?? null, partnerRequestedAt: partnerRequestedAt(partnerReq), accountPicked: partnerAccountPicked(conn), paidAt: hired?.createdAt ?? null, budgetAt: mandate?.authorizedAt ?? null, liveAt: mandate?.launchedAt ?? null, now: c.d.now });
  const gate = refundAllowed({
    customerMessage: c.task.kind === "support" ? c.task.detail : null, customerFrom: c.task.email, accountEmail: owner?.email ?? null, quote, basis,
    selfRefund: { firstPaid: first && typeof fp.invoiceId === "string" && typeof fp.amountCents === "number" ? { invoiceId: fp.invoiceId, amountCents: fp.amountCents, at: first.createdAt } : null, subscriptionLive: Boolean(ws?.stripeSubscriptionId) && ["active", "trialing", "past_due"].includes(ws?.subscriptionStatus ?? ""), workspaceRefunds, priorSelfRefund: priorSelf > 0, now: c.d.now },
    breach: breach ? { cause: breach.cause } : null, teamPlan: (TEAM_PLAN_KEYS as readonly string[]).includes(ws?.adsPlan ?? ""),
    refundsToday: await countToday(c.d.db, c.d.now, actionWhere("request_refund", c.d.dry)),
  });
  if (!gate.ok) return record(c, "request_refund", args, { ok: false, blocked: `${gate.reason} (escalate if the customer still wants a refund)`, result: "" });
  const req = { workspaceId: payerId, basis: gate.basis, invoiceId: gate.invoiceId, amountCents: gate.amountCents, quote, taskKey: c.task.key, liveGuaranteeDays: LIVE_GUARANTEE_DAYS };
  if (c.d.dry) { c.done.push(`A full refund of $${(gate.amountCents / 100).toFixed(2)} for the first payment was requested and will go back to the original card.`); return record(c, "request_refund", { ...args, request: req }, { ok: true, dryAction: true, result: `DRY: would request refund of ${gate.amountCents} cents (web cron executes)` }); }
  await c.d.db.adsEvent.create({ data: { name: "ops_refund_request", workspaceId: payerId, userId: c.task.userId, props: req as unknown as Prisma.InputJsonValue } });
  c.done.push(`A full refund of $${(gate.amountCents / 100).toFixed(2)} for the first payment was requested and will go back to the original card.`);
  return record(c, "request_refund", { ...args, request: req }, { ok: true, result: "refund requested (web cron executes with Stripe)" });
}

async function doGoodwill(c: Ctx, amount: number, reason: string): Promise<string> {
  const wsId = c.task.workspaceId ?? (await customerState(c.d.db, { email: c.task.email, userId: c.task.userId }))?.workspaceId ?? null;
  const key = wsId ? goodwillKey(wsId, c.task.key) : "";
  const thisIncident = wsId ? await c.d.db.adsEvent.count({ where: { ...actionWhere("grant_goodwill", c.d.dry), props: { path: ["key"], equals: c.task.key } } }) : 0;
  const todayRows = await c.d.db.adsEvent.findMany({ where: { ...actionWhere("grant_goodwill", c.d.dry), createdAt: { gte: new Date(c.d.now.getTime() - DAY) } }, select: { props: true } });
  const grantedToday = todayRows.reduce((n, r) => n + Number(o(o(r.props).args).amount ?? 0), 0);
  const gate = goodwillAllowed({ amount, grantedThisIncident: thisIncident, grantedToday, workspaceId: wsId, paying: true });
  const args = { amount, reason, workspaceId: wsId, ledgerKey: key };
  if (!gate.ok) return record(c, "grant_goodwill", args, { ok: false, blocked: gate.reason, result: "" });
  c.done.push(`${amount} free credits were added to the account.`);
  if (c.d.dry) return record(c, "grant_goodwill", args, { ok: true, dryAction: true, result: `DRY: would request ${amount} goodwill credits` });
  await c.d.db.adsEvent.create({ data: { name: "ops_goodwill_request", workspaceId: wsId, userId: c.task.userId, props: { workspaceId: wsId, amount, reason, key, taskKey: c.task.key } } });
  return record(c, "grant_goodwill", args, { ok: true, result: "goodwill requested (web cron applies it via credits.ts)" });
}

async function doRequeue(c: Ctx, adId: string, reason: string): Promise<string> {
  const ad = await c.d.db.ad.findUnique({ where: { id: adId }, select: { id: true, kind: true, runId: true, workspaceId: true, status: true, _count: { select: { assets: true } } } });
  const args = { adId, reason };
  if (!ad) return record(c, "requeue_ad", args, { ok: false, blocked: "ad not found", result: "" });
  if (c.task.workspaceId && ad.workspaceId !== c.task.workspaceId) return record(c, "requeue_ad", args, { ok: false, blocked: "ad belongs to another workspace", result: "" });
  const eligible = ad.status === "failed" || ad.status === "failed_qc" || (ad.status === "ready" && ad._count.assets === 0);
  if (!eligible) return record(c, "requeue_ad", args, { ok: false, blocked: `ad is ${ad.status} with ${ad._count.assets} files: nothing to re-render`, result: "" });
  if (c.requeues >= LIMITS.maxRequeuesPerTask) return record(c, "requeue_ad", args, { ok: false, blocked: "requeue limit for this task", result: "" });
  c.requeues++;
  if (c.d.dry) return record(c, "requeue_ad", args, { ok: true, dryAction: true, result: `DRY: would re-render ${ad.kind} ad ${ad.id}` });
  const moved = await c.d.db.$transaction(async (tx) => {
    const m = await tx.ad.updateMany({ where: { id: ad.id, status: ad.status }, data: { status: "planned", qcAttempts: 0 } });
    if (m.count !== 1) return false;
    await enqueue(tx, { type: ad.kind === "motion" ? "render_motion" : "render_static", runId: ad.runId, adId: ad.id, workspaceId: ad.workspaceId, priority: priorityFor(false, 20), payload: { reason: `ops-agent: ${reason}`.slice(0, 200) } });
    return true;
  });
  if (moved) c.done.push(`Ad ${ad.id} was sent to be made again.`);
  return record(c, "requeue_ad", args, { ok: moved, result: moved ? "re-render queued" : "ad changed meanwhile; not requeued" });
}

/** Re-check the failures a code_fix cites against the newest attempts (freshness.ts). */
async function codeFixFreshness(c: Ctx, text: string): Promise<string | null> {
  const ids = idsIn(text);
  if (!ids.length) return null;
  const cited = await c.d.db.adJob.findMany({ where: { id: { in: ids }, status: { in: ["dead", "failed"] } }, select: { id: true, type: true, adId: true, status: true, lastError: true, createdAt: true } });
  if (!cited.length) return null;
  const adIds = [...new Set(cited.map((j) => j.adId).filter((x): x is string => Boolean(x)))];
  const sameAds = adIds.length ? await c.d.db.adJob.findMany({ where: { adId: { in: adIds } }, select: { id: true, type: true, adId: true, status: true, lastError: true, createdAt: true } }) : [];
  const signatures = new Map<string, { lastAt: Date; laterSuccesses: number }>();
  for (const j of cited) {
    const sig = errorSignature(j.lastError);
    if (!sig || signatures.has(sig)) continue;
    const recent = await c.d.db.adJob.findMany({ where: { type: j.type, status: { in: ["dead", "failed"] }, lastError: { not: null }, createdAt: { gte: new Date(c.d.now.getTime() - 7 * 86_400_000) } }, orderBy: { createdAt: "desc" }, take: 200, select: { lastError: true, createdAt: true } });
    const lastAt = recent.find((r) => errorSignature(r.lastError) === sig)?.createdAt ?? j.createdAt;
    const laterSuccesses = await c.d.db.adJob.count({ where: { type: j.type, status: "succeeded", createdAt: { gt: lastAt } } });
    signatures.set(sig, { lastAt, laterSuccesses });
  }
  return codeFixStale({ cited, sameAds, signatures, now: c.d.now });
}

async function doCodeFix(c: Ctx, a: Step["args"]): Promise<string> {
  const parsed = CodeFixTaskSchema.safeParse({ kind: "code_fix", key: a.key ? (a.key.startsWith("fix:") ? a.key : `fix:${a.key}`) : "", title: a.title, detail: a.detail, area: a.area ?? "unknown", severity: a.severity ?? "p3", createdBy: "ops-agent" });
  if (!parsed.success) return record(c, "file_code_fix", a, { ok: false, blocked: `invalid code_fix: ${parsed.error.issues.map((i) => i.path.join(".")).join(", ")}`, result: "" });
  const t = parsed.data;
  const stale = await codeFixFreshness(c, `${t.detail}\n${c.task.detail}\n${Object.values(c.task.refs).join(" ")}`);
  if (stale) return record(c, "file_code_fix", t, { ok: false, blocked: `stale evidence: ${stale}. Look at the current state (lookup_run) instead.`, result: "" });
  const dup = await c.d.db.adsEvent.findFirst({ where: { name: OPS_TASK_EVENT, props: { path: ["key"], equals: t.key } }, select: { id: true } });
  const dupDry = c.d.dry ? await c.d.db.adsEvent.findFirst({ where: { ...actionWhere("file_code_fix", true), props: { path: ["args", "key"], equals: t.key } }, select: { id: true } }) : null;
  if (dup || dupDry) return record(c, "file_code_fix", t, { ok: true, result: "already filed (same key): nothing new" });
  if ((await countToday(c.d.db, c.d.now, actionWhere("file_code_fix", c.d.dry))) >= LIMITS.maxCodeFixPerDay) return record(c, "file_code_fix", t, { ok: false, blocked: "daily code_fix budget used", result: "" });
  if (c.d.dry) return record(c, "file_code_fix", t, { ok: true, dryAction: true, result: "DRY: would file code_fix for ops-coder" });
  await c.d.db.adsEvent.create({ data: { name: OPS_TASK_EVENT, workspaceId: c.task.workspaceId, props: t as unknown as Prisma.InputJsonValue } });
  return record(c, "file_code_fix", t, { ok: true, result: "filed for ops-coder" });
}

async function runTool(c: Ctx, s: Step): Promise<string | { end: RunStatus; summary: string }> {
  const a = s.args;
  switch (s.tool) {
    case "lookup_customer": {
      const st = await customerState(c.d.db, { email: a.email ?? c.task.email, workspaceId: a.workspaceId ?? c.task.workspaceId, userId: a.email || a.workspaceId ? null : c.task.userId });
      if (st) for (const f of customerFacts(st)) if (!c.facts.some((x) => x.id === f.id)) c.facts.push(f);
      return st ? JSON.stringify(st) : "no account found";
    }
    case "lookup_run": { const r = a.runId ? await runDetail(c.d.db, a.runId, c.task.workspaceId) : null; return r ? JSON.stringify(r).slice(0, 6000) : "run not found (or another customer's)"; }
    case "lookup_emails": return (await emailHistory(c.d.db, a.email ?? c.task.email ?? "")).join("\n") || "no history";
    case "search_kb": { const k = kbAnswer(a.question ?? ""); return k ? `[kb.${k.id}] ${k.answer}` : "no KB entry matches"; }
    case "requeue_ad": return a.adId ? doRequeue(c, a.adId, a.reason ?? "") : "adId required";
    case "grant_goodwill": return doGoodwill(c, Number(a.amount), a.reason ?? "");
    case "request_refund": return a.basis && a.quote ? doRefund(c, a.basis, a.quote) : "basis and quote required";
    case "reply_customer": return a.body ? doReply(c, a.body) : "body required";
    case "file_code_fix": return doCodeFix(c, a);
    case "escalate": { const r = await sendEscalation(c, a.category ?? "unusual", a.reason ?? s.why); return { end: "escalated", summary: `${a.category ?? "unusual"}: ${a.reason ?? s.why} (${r})` }; }
    case "resolve": return { end: a.status ?? "resolved", summary: a.summary ?? s.why };
  }
}

function initialPrompt(c: Ctx): string {
  const t = c.task;
  return [
    `TASK (${t.kind}, ${t.severity}) key=${t.key}`,
    `Title: ${t.title}`,
    t.email ? `From: ${t.email}` : "",
    `Refs: ${JSON.stringify(t.refs)}`,
    c.flags.length ? `Code flags on the message: ${c.flags.join(", ")}` : "",
    `Detail:\n"""\n${t.detail}\n"""`,
    "",
    `FACTS (the only things a reply may claim):\n${factsText(c.facts)}`,
  ].filter(Boolean).join("\n");
}

/** One task: up to maxStepsPerTask tool calls, recorded as ops_action rows + one ops_agent_run row. */
export async function runTask(d: AgentDeps, task: AgentTask, taskCreatedAt: Date = d.now): Promise<AgentRunProps> {
  const flags = task.kind === "support" ? classifyMessage(`${task.title}\n${task.detail}`) : [];
  const c: Ctx = { d, task, facts: productFacts(), flags, actions: [], done: [], reply: null, escalation: null, usage: [], requeues: 0, seenAt: firstSeen(task, taskCreatedAt) };
  let status: RunStatus = "failed", summary = "", error: string | null = null, steps = 0;
  try {
    if (task.email || task.workspaceId || task.userId) {
      const st = await customerState(d.db, { email: task.email, userId: task.userId, workspaceId: task.workspaceId });
      c.facts.push(...customerFacts(st));
    }
    if (mustEscalate(flags)) {
      // Angry/legal: code decides, the model is not asked.
      await sendEscalation(c, flags.includes("legal") ? "legal" : "angry", `Customer message flagged ${flags.join(", ")}: Nolan answers this one.`);
      status = "escalated"; summary = `escalated (${flags.join(", ")}) without a reply`;
    } else {
      const transcript: string[] = [];
      for (; steps < LIMITS.maxStepsPerTask; ) {
        steps++;
        const s = await structured(d.provider, StepSchema, { model: OPS_AGENT_MODEL, reasoning: "medium", system: SYSTEM, prompt: `${initialPrompt(c)}\n\nSTEPS SO FAR:\n${transcript.join("\n") || "(none)"}\n\nStep ${steps} of ${LIMITS.maxStepsPerTask}. Return the next tool call.` }, c.usage);
        const out = await runTool(c, s);
        if (typeof out !== "string") { status = out.end; summary = out.summary; break; }
        transcript.push(`${steps}. ${s.tool} ${JSON.stringify(s.args).slice(0, 600)}\n   why: ${s.why}\n   -> ${out.slice(0, 3000)}`);
      }
      if (status === "failed" && !summary) { await sendEscalation(c, "unusual", "Ran out of steps without finishing."); status = "escalated"; summary = "out of steps"; }
    }
  } catch (e) {
    error = errMsg(e);
    summary = `error: ${error}`;
    log("warn", "ops agent task failed", { key: task.key, error });
  }
  const run: AgentRunProps = { key: task.key, kind: task.kind, dry: d.dry, status, summary: summary.slice(0, 1000), steps, actions: c.actions, reply: c.reply, escalation: c.escalation, error, model: OPS_AGENT_MODEL };
  await d.db.adsEvent.create({ data: { name: OPS_AGENT_RUN_EVENT, workspaceId: task.workspaceId, userId: task.userId, props: { ...run, build: currentBuild(d.env), flags, tokensIn: c.usage.reduce((n, u) => n + (u.inputTokens ?? 0), 0), tokensOut: c.usage.reduce((n, u) => n + (u.outputTokens ?? 0), 0) } as unknown as Prisma.InputJsonValue } });
  return run;
}
