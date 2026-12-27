// Plan section 5: "After 2,000 emails with no positive reply, stop and rewrite." Nolan (21 Dec 2026): cold email must not stop
// itself. So when the online-store message hits that rule, Kly stops THAT message and rewrites it: it retires every live
// online-store body arm and writes 3 new ones (Codex, the same compliance checks as every arm). Sending carries on with the
// new copy, and the governor's no-positive window restarts at the new arms (copyLiveSince = oldest live online body arm).
// Complaint and bounce stops are untouched. At most one rewrite per REWRITE_GAP_MS; if the AI is down or nothing passes the
// checks, the governor stops sending as before (fails closed) and alerts.
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { COPY_STYLE_GUIDE } from "../../src/lib/ads/outbound/copy";
import { WRITING_RULES } from "../../src/lib/writing-style";
import { ask, type AIProvider } from "./ai";
import { armAudience, checkArmContent } from "./arms";
import type { Db } from "./db";
import { addCost, decide } from "./settings";

export const REWRITE_GAP_MS = 12 * 3600_000;
export const REWRITE_MARK = "store_copy_rewrite";

const Schema = z.object({
  variants: z.array(z.object({ key: z.string().min(2).max(30), template: z.string().max(700), rationale: z.string().max(300) })).min(1).max(4),
});

/** The gift is drawn when the prospect opens {link}, so copy must never say the ads already exist. */
const CLAIMS_MADE = /\b(i|we|ozzy) (made|built|created|designed|drew)\b|\bhere'?s your\b|\bmade (you|this|these)\b|\battached\b|\balready (made|built)\b/i;

/** Valid new online-store bodies: lint-clean, no "already made" claim, signed by Nolan, unique keys. */
export function acceptRewrite(vs: ReadonlyArray<{ key: string; template: string }>, existingKeys: ReadonlySet<string>, stamp: string): Array<{ key: string; content: Record<string, unknown> }> {
  const out: Array<{ key: string; content: Record<string, unknown> }> = [];
  for (const v of vs) {
    const key = `r${stamp}-${v.key.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "")}`.slice(0, 40);
    const template = v.template.trim();
    const content = { template, audience: "online", timing: "any" };
    if (checkArmContent("body", content) || CLAIMS_MADE.test(template.replace(/\{\w+\}/g, "X")) || !/nolan/i.test(template)) continue;
    if (existingKeys.has(`body:${key}`) || out.some((o) => o.key === key)) continue;
    out.push({ key, content });
  }
  return out;
}

const SYSTEM = [
  "You rewrite Kly's first cold email to owners of small US online stores (Shopify and similar).",
  "The offer, exactly: open the link and Ozzy (Komendly's AI) writes three Facebook/Instagram ads for their store from their own website, free, no card; they post the ads themselves. Reply 'no' and we stop.",
  "The ads do NOT exist yet: they are drawn when the owner opens {link}. Never say they are made, attached or waiting.",
  "Placeholders allowed: {business} (store name) and {link} (exactly once). Sign off with: — Nolan, founder, Komendly",
  "Under 70 words. Plain text, one short question or line first, no greeting word at the start, no prices, no results, no urgency, no flattery.",
  "The previous versions got no positive reply: write 3 clearly DIFFERENT angles, not small edits of them.",
  COPY_STYLE_GUIDE,
].join(" ") + `\n\nRules for every email:\n${WRITING_RULES}`;

/** Retire the live online-store bodies and write new ones. Returns a one-line summary, or null when it could not rewrite. */
export async function rewriteStoreCopy(db: Db, provider: AIProvider | null, now: Date, reason: string): Promise<string | null> {
  if (!provider) return null;
  const recent = await db.klyDecision.findFirst({ where: { kind: "arm_new", createdAt: { gte: new Date(now.getTime() - REWRITE_GAP_MS) }, data: { path: ["mark"], equals: REWRITE_MARK } }, select: { id: true } });
  if (recent) return null;
  const [recentBodies, liveBodies, replies] = await Promise.all([
    db.klyArm.findMany({ where: { dimension: "body" }, orderBy: { createdAt: "desc" }, take: 60 }),
    db.klyArm.findMany({ where: { dimension: "body", status: { not: "retired" } }, orderBy: { createdAt: "desc" } }),
    db.outboundSend.findMany({ where: { replied: true, replySnippet: { not: null }, lead: { niche: "online stores" } }, orderBy: { sentAt: "desc" }, take: 12, select: { replySnippet: true, lead: { select: { replyIntent: true } } } }),
  ]);
  const online = recentBodies.filter((a) => armAudience(a.content) === "online");
  const live = liveBodies.filter((a) => armAudience(a.content) === "online");
  const history = online.slice(0, 15).map((a) => `[${a.status}] sends=${a.sends} clicks=${a.clicks} replies=${a.replies} positive=${a.positiveReplies} signups=${a.signups} paid=${a.paid} :: ${String((a.content as { template?: string }).template ?? "").replace(/\n+/g, " / ").slice(0, 400)}`);
  const r = await ask(provider, Schema, {
    system: SYSTEM,
    prompt: [`Why: ${reason}.`, `Past online-store bodies (newest first):\n${history.join("\n") || "(none)"}`, `Recent store replies:\n${replies.map((x) => `[${x.lead.replyIntent ?? "?"}] ${(x.replySnippet ?? "").slice(0, 200)}`).join("\n") || "(none)"}`].join("\n\n"),
    reasoning: "medium",
  });
  const [, keyRows] = await Promise.all([
    addCost(db, null, r.costMicros, now),
    db.klyArm.findMany({ where: { dimension: "body" }, select: { dimension: true, key: true } }),
  ]);
  const keys = new Set(keyRows.map((a) => `${a.dimension}:${a.key}`));
  const stamp = now.toISOString().slice(5, 10).replace("-", "");
  const fresh = acceptRewrite(r.out.variants, keys, stamp);
  if (fresh.length < 2) return null; // keep the old copy and let the governor stop + alert rather than run on one untested line
  if (typeof db.$transaction === "function") {
    await db.$transaction(async (tx) => {
      await Promise.all(fresh.map((f) => tx.klyArm.create({ data: { dimension: "body", key: f.key, content: f.content as Prisma.InputJsonValue, origin: "ai", rationale: `Auto-rewrite: ${reason}`.slice(0, 300) } })));
      if (live.length) await tx.klyArm.updateMany({ where: { id: { in: live.map((a) => a.id) } }, data: { status: "retired", retiredAt: now } });
    });
  } else {
    await Promise.all(fresh.map((f) => db.klyArm.create({ data: { dimension: "body", key: f.key, content: f.content as Prisma.InputJsonValue, origin: "ai", rationale: `Auto-rewrite: ${reason}`.slice(0, 300) } })));
    if (live.length) await db.klyArm.updateMany({ where: { id: { in: live.map((a) => a.id) } }, data: { status: "retired", retiredAt: now } });
  }
  const summary = `Rewrote the online-store email (${reason}): retired ${live.map((a) => a.key).join(", ") || "nothing"}; new ${fresh.map((f) => f.key).join(", ")}. Sending continues; the 2,000-email count restarts.`;
  await decide(db, "arm_new", summary, { mark: REWRITE_MARK, retired: live.map((a) => a.key), created: fresh.map((f) => f.key) });
  return summary;
}
