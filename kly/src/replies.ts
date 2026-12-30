// Reply handling: AI-classify each human reply's intent; interested/question -> a short threaded auto-answer from the
// same mailbox (known facts only, max 2 per lead), anything uncertain -> founder alert; not_interested/unsubscribe ->
// suppress; not_now -> noted; auto_reply/OOO -> ignored.
import { inMonthlyTest } from "./monthly-fit";
import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { ADS_GUARANTEE, PLANS_FOR_SALE } from "../../src/lib/ads/billing-config";
import { OZZY_DEPT_ONE_LINE, OZZY_DEPT_PRICE_LINE, OZZY_OK_LINE, OZZY_SPEND_LINE } from "../../src/lib/ads/ozzy-offer";
import { claimLink, signature, unsubscribeHeaders, unsubscribeLink } from "../../src/lib/ads/outbound/copy";
import { emailDomain, type MailboxEnv } from "../../src/lib/ads/outbound/policy";
import type { InboundClass } from "../../src/lib/ads/outbound/inbound";
import { ask, type AIProvider } from "./ai";
import type { Db } from "./db";
import { errMsg, log } from "./log";
import type { OutboundEnv, Transport } from "./sender";
import { addCost } from "./settings";
import { WRITING_RULES } from "../../src/lib/writing-style";

export const INTENTS = ["interested", "question", "not_now", "not_interested", "unsubscribe", "auto_reply", "other"] as const;
export type Intent = (typeof INTENTS)[number];
export const MAX_AUTO_REPLIES = 2;

export type AlertFn = (subject: string, text: string) => Promise<void>;
export type ReplyAction = "ignore" | "suppress" | "note" | "auto_reply" | "alert";

/** What to do with a classified reply. */
export function planReply(p: { intent: Intent; autoReply: boolean; autoReplies: number; canSend: boolean }): ReplyAction {
  switch (p.intent) {
    case "auto_reply":
      return "ignore";
    case "not_interested":
    case "unsubscribe":
      return "suppress";
    case "not_now":
      return "note";
    case "interested":
    case "question":
      return p.autoReply && p.canSend && p.autoReplies < MAX_AUTO_REPLIES ? "auto_reply" : "alert";
    default:
      return "alert";
  }
}

const IntentSchema = z.object({ intent: z.enum(INTENTS) });

export async function classifyIntent(provider: AIProvider | null, c: Pick<InboundClass, "subject" | "snippet">): Promise<{ intent: Intent; costMicros: number }> {
  if (!provider) return { intent: "other", costMicros: 0 };
  const r = await ask(provider, IntentSchema, {
    system: "Classify a reply to a cold email that offered a free Facebook/Instagram ad. interested = wants it / positive; question = asks something; not_now = maybe later; not_interested = no; unsubscribe = stop emailing; auto_reply = out-of-office or automatic; other = anything else.",
    prompt: `Subject: ${c.subject}\n\n${c.snippet.slice(0, 1500)}`,
    reasoning: "low",
  });
  return { intent: r.out.intent, costMicros: r.costMicros };
}

/** The only things Kly may say about Komendly (prices come from the live billing config). */
export function komendlyFacts(): string {
  // Only plans a new buyer can actually buy (hidden ones were quoted before), led by the main offer's own lines (ozzy-offer.ts).
  const plans = PLANS_FOR_SALE.map((p) => `${p.name}: $${(p.priceCents / 100).toFixed(0)}/month`).join("; ");
  return [
    "Komendly turns a business's own website into Facebook and Instagram ads. Its ad wizard is called Ozzy.",
    "The ad we sent is free to keep and use, no strings attached. The claim link lets them get it plus a few more made the same way, free.",
    `The main plan is Ozzy Ad Department: ${OZZY_DEPT_ONE_LINE} ${OZZY_DEPT_PRICE_LINE}. ${OZZY_SPEND_LINE} ${OZZY_OK_LINE}`,
    "All monthly plans: " + plans + ".",
    ADS_GUARANTEE,
    "They can also download the images and run them themselves.",
    "They can unsubscribe anytime; we won't email again unless they reply.",
  ].join("\n");
}

const AnswerSchema = z.object({ answer: z.string().max(700), confident: z.boolean() });

/** Validate an AI answer: short, no links/emails/prices beyond the facts' wording, no hype. Error or null. */
export function checkAnswer(a: string): string | null {
  const t = a.trim();
  if (t.length < 20 || t.length > 700) return "length";
  if (/https?:|www\.|@/i.test(t)) return "link or address";
  if (/\b(guarantee(d)? (results|leads|sales)|roi|#1|act now|limited time|urgent)\b/i.test(t)) return "claim";
  return null;
}

export function replyEmail(o: { answer: string; senderName: string; claimUrl: string; postalAddress: string; unsubscribeUrl: string }): string {
  return [o.answer.trim(), "", `Your ad is here: ${o.claimUrl}`, "", ...signature(o.senderName), "", "--", `Komendly, ${o.postalAddress}`, `Not for you? Reply "stop" or unsubscribe: ${o.unsubscribeUrl}`].join("\n");
}

export async function suppress(db: Db, value: string, kind: "email" | "domain", reason: string): Promise<void> {
  const v = value.trim().toLowerCase();
  if (!v) return;
  await db.outboundSuppression.upsert({ where: { value: v }, create: { value: v, kind, reason }, update: {} });
}

export interface ReplyDeps {
  db: Db;
  provider: AIProvider | null;
  alert: AlertFn;
  autoReply: boolean;
  cfg: OutboundEnv;
  mailbox: MailboxEnv | null;
  transport: ((m: MailboxEnv) => Transport) | null;
  now?: () => Date;
}

type Lead = NonNullable<Awaited<ReturnType<Db["outboundLead"]["findFirst"]>>>;

export async function handleReply(d: ReplyDeps, x: { lead: Lead; sendId: string | undefined; mailboxId: string; c: InboundClass; inboundMessageId: string | null }): Promise<string> {
  const { db, lead, c } = { db: d.db, lead: x.lead, c: x.c };
  const now = d.now?.() ?? new Date();
  // Automated mail never counts as a reply (no repliedAt, so KlyDaily.replies/positive and arm stats stay human-only).
  if (c.kind === "auto_reply") return "auto_reply ignored";
  let intent: Intent = "other";
  try {
    const r = await classifyIntent(d.provider, c);
    intent = r.intent;
    await addCost(db, lead.id, r.costMicros, now);
  } catch (e) {
    log("warn", "kly intent failed", { error: errMsg(e) });
  }
  if (c.kind === "unsubscribe") intent = "unsubscribe";
  const autoReplies = await db.outboundSend.count({ where: { leadId: lead.id, kind: "reply" } });
  const action = planReply({ intent, autoReply: d.autoReply && !inMonthlyTest(lead.systemData), autoReplies, canSend: Boolean(d.mailbox && d.transport && d.provider) });
  if (action === "ignore") {
    await markInboundAuto(db, inboundReplyProps(c, { mailbox: d.mailbox?.address ?? null, leadId: lead.id, inboundMessageId: x.inboundMessageId, now }).emailId, "ai: auto_reply");
    return "auto_reply ignored";
  }
  // Any human reply ends the sequence (guard counter increment so retries never double-count).
  const newlyReplied = x.sendId
    ? (await db.outboundSend.updateMany({ where: { id: x.sendId, replied: false }, data: { replied: true, replySnippet: c.snippet.slice(0, 500) } })).count > 0
    : true;
  if (newlyReplied) await db.outboundMailbox.update({ where: { id: x.mailboxId }, data: { repliedTotal: { increment: 1 } } });
  if (action === "suppress") {
    await suppress(db, lead.email, "email", intent === "unsubscribe" ? "reply_stop" : "not_interested");
    if (c.fromAddress && emailDomain(c.fromAddress) === lead.domain) await suppress(db, lead.domain, "domain", "reply_stop");
    await db.outboundLead.update({ where: { id: lead.id }, data: { status: lead.status === "signed_up" || lead.status === "paid" ? lead.status : "unsubscribed", repliedAt: lead.repliedAt ?? now, replyIntent: intent } });
    return `suppressed (${intent})`;
  }
  await db.outboundLead.update({ where: { id: lead.id }, data: { status: lead.status === "signed_up" || lead.status === "paid" ? lead.status : "replied", repliedAt: lead.repliedAt ?? now, replyIntent: intent } });
  if (action === "note") return "noted (not now)";
  const claimUrl = claimLink(d.cfg.base, lead.claimToken);
  const unsubscribeUrl = unsubscribeLink(d.cfg.base, lead.unsubToken);
  let why = action === "alert" ? (autoReplies >= MAX_AUTO_REPLIES ? "auto-reply limit reached" : `intent ${intent}`) : "";
  if (action === "auto_reply" && d.provider && d.mailbox && d.transport) {
    try {
      const r = await ask(d.provider, AnswerSchema, {
        system: `You answer a small business owner who replied to Komendly's cold email (Ozzy, Komendly's ad wizard, made them a free ad). Write 1-4 short, friendly, plain sentences. Use ONLY these facts; if the answer isn't in them, set confident=false.\n${komendlyFacts()}\nNo links (one is added after your text), no greeting line, no sign-off, no hype.\n\n${WRITING_RULES}`,
        prompt: `Their message (subject "${c.subject}"):\n${c.snippet.slice(0, 1500)}`,
        reasoning: "medium",
      });
      await addCost(db, lead.id, r.costMicros, now);
      const bad = checkAnswer(r.out.answer);
      if (r.out.confident && !bad) {
        const m = d.mailbox;
        const text = replyEmail({ answer: r.out.answer, senderName: m.name, claimUrl, postalAddress: d.cfg.postalAddress, unsubscribeUrl });
        const subject = /^re:/i.test(c.subject) ? c.subject : `Re: ${c.subject || lead.businessName}`;
        const messageId = `<${randomUUID()}@${m.address.split("@")[1] ?? "getkomendly.com"}>`;
        const refs = [...c.refs, ...(x.inboundMessageId ? [x.inboundMessageId] : [])].join(" ");
        await d.transport(m)({ from: `"${m.name}" <${m.address}>`, to: c.fromAddress ?? lead.email, subject, text, messageId, headers: { ...unsubscribeHeaders(unsubscribeUrl, m.address), ...(x.inboundMessageId ? { "In-Reply-To": x.inboundMessageId } : {}), ...(refs ? { References: refs } : {}) } });
        await db.outboundSend.create({ data: { leadId: lead.id, mailboxId: x.mailboxId, step: 0, messageId, toEmail: c.fromAddress ?? lead.email, subject, body: text, copySource: "ai", sentAt: now, kind: "reply" } });
        return `auto-replied (${intent})`;
      }
      why = bad ? `draft rejected: ${bad}` : "not confident";
    } catch (e) {
      why = `auto-reply failed: ${errMsg(e)}`;
    }
  }
  await d.alert(
    `[Kly] Reply from ${lead.businessName} (${intent})`.slice(0, 120),
    [`${lead.businessName} (${lead.website}) replied; Kly did not answer automatically (${why}).`, "", `From: ${c.fromAddress ?? lead.email}`, `Subject: ${c.subject}`, "", c.snippet || "(no text)", "", `Claim link: ${claimUrl}`, "Answer them from the outbound mailbox. Their sequence is stopped."].join("\n"),
  ).catch((e: unknown) => log("warn", "kly reply alert failed", { error: errMsg(e) }));
  return `alerted (${intent})`;
}

// ---------------------------------------------------------------------------
// Web inbox record: every human inbound message is also an AdsEvent "email_replied" (/admin/ads/inbox reads these), so a
// reply survives a missing/failed alert email and a reply matching no lead is kept instead of dropped.

export const REPLY_EVENT = "email_replied";

export interface InboundReplyProps {
  source: "kly";
  /** Dedupe + "Mark handled" key in the web inbox: "kly:<Message-ID>" (or a content hash when there is none). */
  emailId: string;
  from: string | null;
  subject: string;
  snippet: string;
  /** Same as snippet: the web inbox shows props.text. */
  text: string;
  mailbox: string | null;
  leadId: string | null;
  /** classifyInbound kind: reply | unsubscribe | auto_reply | other. */
  kind: string;
  receivedAt: string;
  /** Automated (autoresponder, helpdesk ticket, "verify you are human" challenge): same flag the web inbound route sets
   * (lifecycle ignores auto rows). Counts of real replies must exclude auto=true. Absent = a person. */
  auto?: true;
  autoReason?: string;
}

/** Pure: the AdsEvent props for one inbound message. */
export function inboundReplyProps(c: InboundClass, x: { mailbox: string | null; leadId: string | null; inboundMessageId: string | null; now: Date }): InboundReplyProps {
  const snippet = c.snippet.slice(0, 2000);
  const emailId = `kly:${x.inboundMessageId ?? createHash("sha256").update([x.mailbox, c.fromAddress, c.subject, snippet].join("\n")).digest("hex").slice(0, 32)}`;
  const auto = c.kind === "auto_reply" ? { auto: true as const, autoReason: (c.autoReason ?? "auto_reply").slice(0, 80) } : {};
  return { source: "kly", emailId, from: c.fromAddress, subject: c.subject.slice(0, 300), snippet, text: snippet, mailbox: x.mailbox, leadId: x.leadId, kind: c.kind, receivedAt: x.now.toISOString(), ...auto };
}

/** The AI intent classifier said auto_reply: flag the already-written inbox row so it leaves the real-reply counts. Never throws. */
export async function markInboundAuto(db: Db, emailId: string, reason: string): Promise<void> {
  try {
    const row = await db.adsEvent.findFirst({ where: { name: REPLY_EVENT, props: { path: ["emailId"], equals: emailId } }, select: { id: true, props: true } });
    if (!row) return;
    const props = { ...((row.props ?? {}) as Record<string, unknown>), auto: true, autoReason: reason };
    await db.adsEvent.update({ where: { id: row.id }, data: { props: props as Prisma.InputJsonValue } });
  } catch (e) {
    log("warn", "kly reply auto flag not written", { emailId, error: errMsg(e) });
  }
}

/** Write the inbox row once per message (a re-polled message is skipped). Never throws; returns true when written. */
export async function recordInboundReply(db: Db, c: InboundClass, x: { mailbox: string | null; leadId: string | null; workspaceId?: string | null; inboundMessageId: string | null; now: Date }): Promise<boolean> {
  const props = inboundReplyProps(c, x);
  try {
    const dup = await db.adsEvent.findFirst({ where: { name: REPLY_EVENT, props: { path: ["emailId"], equals: props.emailId } }, select: { id: true } });
    if (dup) return false;
    await db.adsEvent.create({ data: { name: REPLY_EVENT, workspaceId: x.workspaceId ?? null, props: props as unknown as Prisma.InputJsonValue } });
    return true;
  } catch (e) {
    log("warn", "kly reply not recorded in the web inbox", { emailId: props.emailId, error: errMsg(e) });
    return false;
  }
}
