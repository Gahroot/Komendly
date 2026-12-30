// Inbound auto-responder, server side. Fail closed: any error = no send (the reply is still stored and forwarded).
import { prisma } from "@/lib/prisma";
import { founderFrom } from "./lifecycle/founder";
import { sendAdsMail } from "./mailer";
import { reviewGate, type TextFn } from "@/lib/growth/review-gate";
import { gatewayText } from "@/lib/ai-gateway/client";
import { kbAnswer } from "@/lib/ops/kb";
import { withWritingRules } from "@/lib/writing-style";
import { getSelfRefundEligibility } from "./self-refund";
import { getLaunchOfferState } from "./launch-offer";
import { accountFacts, ANSWER_FACTS, AUTO_HEADER, buildAutoReply, CLASSIFY_SCHEMA, CLASSIFY_SYSTEM, classifyByRules, guardrailBlock, loopSkipReason, needsHuman, needsYouText, okUnanswered, parseCategory, repliesTo, SENDER_WINDOW_MS, threadKey, type NeedsYouCause, type ReplyCategory } from "./auto-reply";

export interface InboundReply {
  emailId: string;
  from: string;
  fromName: string | null;
  subject: string;
  text: string;
  headers: Record<string, string | null>;
  userId: string | null;
  workspaceId: string | null;
  forwardTo: string;
}
export interface AutoReplyOutcome { category: ReplyCategory | null; replied: string | null; flagged: boolean; skipped: string | null }

const PAYING = ["active", "trialing", "past_due"];

/** AI text for the web app: through the AI gateway (Postgres -> engine -> owner's Codex subscription). Never an API key; throws (fail closed) when the gateway is off, slow or failing. docs/ops/ai-policy.md */
export const webText: TextFn = (req) => gatewayText(req, { purpose: "web_text", requester: "web", timeoutMs: 15_000 });

export async function handleAutoReply(r: InboundReply, text: TextFn = webText): Promise<AutoReplyOutcome> {
  const out: AutoReplyOutcome = { category: null, replied: null, flagged: false, skipped: null };
  let paying = false;
  // "Needs you": every reply that gets no auto-answer (except loops, spam, out-of-office) is flagged for Nolan on the
  // existing email_needs_human event (props.needsYou + reason), shown at the top of /admin/ads/inbox. Once per email.
  const needsYou = async (cause: NeedsYouCause, detail?: string | null, extra: Record<string, unknown> = {}): Promise<void> => {
    if (out.flagged) return;
    await prisma.adsEvent.create({ data: { name: "email_needs_human", userId: r.userId, workspaceId: r.workspaceId, props: { emailId: r.emailId, from: r.from, subject: r.subject, category: out.category ?? "unclassified", paying, needsYou: true, cause, reason: needsYouText(cause, detail), ...extra } } });
    out.flagged = true;
  };
  try {
    const skip = loopSkipReason({ from: r.from, subject: r.subject, headers: r.headers, forwardTo: r.forwardTo });
    if (skip) return { ...out, skipped: skip };

    const [user, ws] = await Promise.all([
      r.userId ? prisma.user.findUnique({ where: { id: r.userId }, select: { id: true, email: true, name: true, subscriptionStatus: true } }) : null,
      r.workspaceId ? prisma.adsWorkspace.findUnique({ where: { id: r.workspaceId } }) : null,
    ]);
    paying = Boolean((ws && PAYING.includes(ws.subscriptionStatus) && ws.stripeSubscriptionId) || (user && PAYING.includes(user.subscriptionStatus ?? "")));

    let category = classifyByRules(r.text, { paying });
    let aiError: string | null = null;
    if (!category) {
      try {
        const ai = await text({ system: CLASSIFY_SYSTEM, prompt: `Subject: ${r.subject}\n\n${r.text.slice(0, 3000)}`, jsonSchema: CLASSIFY_SCHEMA as unknown as Record<string, unknown> });
        category = parseCategory(ai.json ?? ai.text) ?? "other";
      } catch (e) { category = "other"; aiError = e instanceof Error ? e.message.slice(0, 120) : "AI call failed"; }
    }
    out.category = category;

    if (needsHuman(category)) {
      let eligible: boolean | null = null;
      if (category === "refund_request" && ws && user) eligible = (await getSelfRefundEligibility(ws, user).catch(() => null))?.ok ?? null;
      await needsYou("needs_human", category, { refundEligible: eligible });
    }
    if (category === "unsubscribe" || category === "not_interested") {
      const already = await prisma.adsEvent.findFirst({ where: { name: "email_unsubscribed", OR: [...(r.userId ? [{ userId: r.userId }] : []), { props: { path: ["email"], equals: r.from } }] }, select: { id: true } });
      if (!already) await prisma.adsEvent.create({ data: { name: "email_unsubscribed", userId: r.userId, workspaceId: r.workspaceId, props: { via: "reply", email: r.from, category } } });
    }
    if (!repliesTo(category)) {
      if (!okUnanswered(category)) await needsYou(aiError ? "ai_failed" : "no_auto_reply", aiError ?? category);
      return { ...out, skipped: "no auto-reply for category" };
    }

    const key = threadKey(r.subject);
    const [senderRecent, threadTotal] = await Promise.all([
      prisma.adsEvent.count({ where: { name: "email_auto_replied", createdAt: { gte: new Date(Date.now() - SENDER_WINDOW_MS) }, props: { path: ["to"], equals: r.from } } }),
      prisma.adsEvent.count({ where: { name: "email_auto_replied", AND: [{ props: { path: ["to"], equals: r.from } }, { props: { path: ["thread"], equals: key } }] } }),
    ]);
    const blocked = guardrailBlock({ senderRecent, threadTotal });
    if (blocked) { await needsYou("rate_limited", blocked); return { ...out, skipped: blocked }; }

    const base = (process.env.NEXT_PUBLIC_APP_URL || "https://www.komendly.com").replace(/\/$/, "");
    const run = r.userId ? await prisma.adRun.findFirst({ where: { userId: r.userId, kind: { notIn: ["gift", "nurture"] } }, orderBy: { createdAt: "desc" }, select: { id: true, url: true, status: true, workspaceId: true } }) : null;
    const adsReady = run?.status === "completed" || run?.status === "partial";
    const offerOpen = !paying && adsReady && run ? (await getLaunchOfferState(run.workspaceId).catch(() => null))?.open ?? false : false;
    const facts = `${ANSWER_FACTS}${accountFacts({ site: run ? run.url.replace(/^https?:\/\//, "").replace(/[\/?#].*$/, "").replace(/[^a-z0-9.-]/gi, "").slice(0, 80) : null, adsReady, paying, runStatus: run?.status ?? null })}`;
    const ctx = { category, firstName: (user?.name ?? r.fromName ?? "").trim().split(/\s+/)[0] || null, runUrl: run ? `${base}/ads/runs/${run.id}` : null, pricingUrl: `${base}/pricing`, billingUrl: `${base}/ads/billing`, paying, offerOpen, answer: null as string | null };
    if (category === "how_to" || category === "interested" || category === "objection") {
      // Deterministic knowledge-base answer first (src/lib/ops/kb.ts, facts from public-offer.ts); skip free_pack pitch if they already have a run.
      const kb = kbAnswer(r.text);
      const usableKb = kb && !(kb.id === "free_pack" && (run || adsReady || paying)) ? kb.answer.slice(0, 600) : null;
      ctx.answer = usableKb ?? await text({
        system: withWritingRules("You write ONE short paragraph (max 60 words, plain text, no greeting, no sign-off, no links) answering a customer's email as Nolan, Komendly's founder. Warm, honest. Use ONLY the facts given. Never promise leads, sales or results. If unsure, say you'll check."),
        prompt: `FACTS:\n${facts}\n\nTheir email:\n${r.text.slice(0, 2000)}`,
      }).then((x) => x.text.trim().slice(0, 600) || null).catch(() => null);
    }
    const body = buildAutoReply(ctx);
    if (!body) { await needsYou("nothing_to_send", category); return { ...out, skipped: "nothing to send" }; }

    const gate = await reviewGate(text, { system: "inbound_auto_reply", kind: "email", itemKey: `reply:${r.emailId}`, content: body, facts });
    await prisma.adsEvent.create({ data: { name: "review_gate", props: { system: "inbound_auto_reply", kind: "email", itemKey: `reply:${r.emailId}`, approved: gate.approved, reasons: gate.verdict.reasons, attempt: 1, ...(gate.style.length ? { style: gate.style } : {}) } } }).catch(() => {});
    if (!gate.approved || !gate.content) { await needsYou("review_gate_blocked", gate.verdict.reasons.join("; ").slice(0, 160) || null); return { ...out, skipped: "review gate blocked" }; }

    const subject = `Re: ${r.subject.replace(/^\s*((re|fw|fwd)\s*:\s*)+/i, "").trim() || "your message"}`.slice(0, 200);
    const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    // Record first: if the send then fails we under-reply rather than double-reply (fail closed).
    await prisma.adsEvent.create({ data: { name: "email_auto_replied", userId: r.userId, workspaceId: r.workspaceId, props: { emailId: r.emailId, to: r.from, category, subject, thread: key } } });
    const outcome = await sendAdsMail({ to: r.from, from: founderFrom(), replyTo: "nolan@prestyj.com", subject, text: gate.content, html: `<pre style="white-space:pre-wrap;font-family:inherit">${esc(gate.content)}</pre>`, headers: { [AUTO_HEADER]: "1", "Auto-Submitted": "auto-replied" } });
    if (outcome !== "sent") await needsYou("send_failed", String(outcome));
    return { ...out, replied: outcome === "sent" ? gate.content : null, skipped: outcome === "sent" ? null : "log only" };
  } catch (err) {
    console.error("[auto-reply] failed closed", err);
    await needsYou("error", err instanceof Error ? err.message.slice(0, 120) : null).catch((e) => console.error("[auto-reply] needs-you flag failed", e));
    return { ...out, skipped: "error" };
  }
}
