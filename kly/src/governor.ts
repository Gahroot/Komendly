// Hard-rule governors (autopilot plan, section 5). Checked every tick before the sender; any stop pauses ALL cold
// sending (warm-up, inbound and opt-outs keep running). Each new stop is logged (KlyDecision "governor") and emailed
// once via the alert path (ADS_ALERT_EMAIL).
//  - complaint:  any spam complaint on a cold email -> stop until an operator resumes.
//  - bounce:     bounce rate above 2% over the last 7 days of cold sends (>= MIN_BOUNCE_SAMPLE sends) -> stop.
//  - no_positive: 2,000 cold emails since the current copy arms went live with zero positive replies -> stop: the
//                 message needs rewriting (shipping new body arms starts a new window).
// Resume: set KLY_GOVERNOR_RESUME_AFTER=<ISO time> on the kly service; anything before it no longer counts.
import { MAX_BOUNCE_RATE, MIN_BOUNCE_SAMPLE, MIN_BOUNCES } from "../../src/lib/ads/outbound/policy";
import type { Prisma } from "@prisma/client";
import type { Db } from "./db";
import type { AlertFn } from "./replies";
import { decide } from "./settings";
import { errMsg, log } from "./log";
import { CAPPED_KINDS, SEQUENCE_KIND } from "./send-kinds";

export const NO_POSITIVE_LIMIT = 2000;
export const BOUNCE_WINDOW_MS = 7 * 86_400_000;
export const POSITIVE_INTENTS = ["interested", "question"];
export type GovernorRule = "complaint" | "bounce" | "no_positive";

export interface GovernorStats {
  complaints: number;
  sends7d: number;
  bounces7d: number;
  sendsSinceCopy: number;
  positiveSinceCopy: number;
  /**
   * The same two numbers for ONLY the online-store copy arms that went live since the window started (emails sent with them, positive
   * replies from leads they were sent to). Agency partner copy runs next to it; one referral reply to an agency-copy email must not
   * keep a store message that has had 2,000 emails and no positive reply alive. Undefined = no online-store copy in the window.
   */
  copySends?: number;
  copyPositive?: number;
  /** Start of the no-positive window (copy live time or the resume time), for the heartbeat line. */
  copySince?: Date | null;
}

export interface GovernorStop {
  rule: GovernorRule;
  reason: string;
  /** Heartbeat line: "stopped: <why>; to resume: <exact step>". */
  status: string;
}

/** The exact step that resumes sending after each stop. */
export function resumeStep(rule: GovernorRule): string {
  const resume = "set KLY_GOVERNOR_RESUME_AFTER to the current UTC time on the kly Railway service (railway variables --service kly --set KLY_GOVERNOR_RESUME_AFTER=$(date -u +%Y-%m-%dT%H:%M:%SZ))";
  if (rule === "no_positive") return `rewrite the cold email (new body arms in src/lib/ads/outbound/copy.ts), deploy kly, then ${resume}`;
  if (rule === "complaint") return `check which mailbox/lead list got the complaint (/admin/ads/outbound), fix or drop it, then ${resume}`;
  return `find the bouncing lead source or mailbox (/admin/ads/outbound), fix it, then ${resume}`;
}

/** Pure: the heartbeat line for a stop. */
export function governorStatus(v: { rule: GovernorRule; reason: string }, s: Pick<GovernorStats, "sendsSinceCopy" | "copySince">): string {
  const why = v.rule === "no_positive" ? `no positive reply in ${s.sendsSinceCopy} sends since ${s.copySince && s.copySince.getTime() > 0 ? s.copySince.toISOString().slice(0, 10) : "the current copy went live"}` : v.reason;
  return `stopped: ${why}; to resume: ${resumeStep(v.rule)}`;
}

/** Pure: the first rule that stops sending, with a human reason; null = keep sending. */
export function governorVerdict(s: GovernorStats): { rule: GovernorRule; reason: string } | null {
  if (s.complaints > 0) return { rule: "complaint", reason: `${s.complaints} spam complaint(s) on cold email` };
  const rate = s.sends7d ? s.bounces7d / s.sends7d : 0;
  if (s.sends7d >= MIN_BOUNCE_SAMPLE && s.bounces7d >= MIN_BOUNCES && rate > MAX_BOUNCE_RATE) return { rule: "bounce", reason: `bounce rate ${(rate * 100).toFixed(1)}% over ${s.sends7d} cold emails in 7 days (limit ${MAX_BOUNCE_RATE * 100}%)` };
  if (s.copySends !== undefined && s.copySends >= NO_POSITIVE_LIMIT && (s.copyPositive ?? 0) === 0) {
    return { rule: "no_positive", reason: `${s.copySends} cold emails with the current online-store copy and no positive reply from any of them: the message needs rewriting (plan section 5)` };
  }
  if (s.sendsSinceCopy >= NO_POSITIVE_LIMIT && s.positiveSinceCopy === 0) return { rule: "no_positive", reason: `${s.sendsSinceCopy} cold emails since the current copy went live and no positive reply: the message needs rewriting` };
  return null;
}

export function resumeAfter(env: NodeJS.ProcessEnv = process.env): Date | null {
  const raw = env.KLY_GOVERNOR_RESUME_AFTER?.trim();
  const d = raw ? new Date(raw) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

/** When the current copy went live: the oldest live online-seller body arm (Dec 3 rewrite: Kly prospects online sellers
 * now; the local bodies stay live only for local leads queued before it), else the oldest live local body arm. */
export async function copyLiveSince(db: Db): Promise<Date | null> {
  const arms = await db.klyArm.findMany({ where: { dimension: "body", status: { not: "retired" } }, select: { createdAt: true, content: true } });
  const online = arms.filter((a) => (a.content as { audience?: unknown } | null)?.audience === "online");
  const local = online.length ? online : arms.filter((a) => (a.content as { audience?: unknown } | null)?.audience !== "agency");
  const t = local.map((a) => a.createdAt.getTime());
  return t.length ? new Date(Math.min(...t)) : null;
}

/**
 * Sends and positive replies attributable to the online-store body arms created since `since` (any status). Empty when there
 * are none. Counts EVERY sequence email to a lead that got one of those bodies, follow-ups included: the 2,000 limit is about
 * emails, and first emails alone were 1,199 of 1,725 (23 Dec 2026). lead.armIds keeps the arms of all the lead's emails.
 */
async function onlineCopyStats(db: Db, since: Date, sequence: { dryRun: boolean; kind: string }): Promise<{ copySends?: number; copyPositive?: number }> {
  const arms = await db.klyArm.findMany({ where: { dimension: "body", createdAt: { gte: since } }, select: { id: true, content: true } });
  const ids = (arms ?? []).filter((a) => (a.content as { audience?: unknown } | null)?.audience === "online" && typeof a.id === "string").map((a) => a.id);
  if (!ids.length) return {};
  const used = { ...sequence, lead: { armIds: { hasSome: ids } } };
  const [copySends, positive] = await Promise.all([
    db.outboundSend.count({ where: { ...used, sentAt: { gte: since } } }),
    db.outboundLead.findMany({ where: { replyIntent: { in: POSITIVE_INTENTS }, repliedAt: { gte: since } }, select: { id: true } }),
  ]);
  if (!positive.length) return { copySends, copyPositive: 0 };
  const hit = await db.outboundSend.findMany({ where: { ...used, sentAt: { gte: since }, leadId: { in: positive.map((l) => l.id) } }, distinct: ["leadId"], select: { leadId: true } });
  return { copySends, copyPositive: hit.length };
}

export async function governorStats(db: Db, now: Date, env: NodeJS.ProcessEnv = process.env): Promise<GovernorStats> {
  const resume = resumeAfter(env);
  const after = (d: Date | null): Date => new Date(Math.max(d?.getTime() ?? 0, resume?.getTime() ?? 0));
  // Complaints and bounces count on hot follow-ups too (they are cold-ish sends from the same mailboxes); the 2,000-send
  // "no positive reply" window counts the cold sequence only.
  const cold = { dryRun: false, kind: { in: CAPPED_KINDS } };
  const sequence = { dryRun: false, kind: SEQUENCE_KIND };
  const weekStart = after(new Date(now.getTime() - BOUNCE_WINDOW_MS));
  const [complaints, sends7d, bounces7d, copyStart] = await Promise.all([
    db.outboundSend.count({ where: { ...cold, complained: true, sentAt: { gte: after(null) } } }),
    db.outboundSend.count({ where: { ...cold, sentAt: { gte: weekStart } } }),
    db.outboundSend.count({ where: { ...cold, bounced: true, sentAt: { gte: weekStart } } }),
    copyLiveSince(db).then(after),
  ]);
  const [sendsSinceCopy, positiveSinceCopy, copy] = await Promise.all([
    db.outboundSend.count({ where: { ...sequence, sentAt: { gte: copyStart } } }),
    db.outboundLead.count({ where: { replyIntent: { in: POSITIVE_INTENTS }, repliedAt: { gte: copyStart } } }),
    onlineCopyStats(db, copyStart, sequence),
  ]);
  return { complaints, sends7d, bounces7d, sendsSinceCopy, positiveSinceCopy, ...copy, copySince: copyStart };
}

/**
 * Loop step: the stop (null = send). A new stop is logged as a KlyDecision with data.alerted=false, then emailed; it is
 * marked alerted only after the send succeeds, so a failed alert is retried next tick (one stop per rule since resume).
 */
/**
 * `rewrite` (Nolan 21 Dec 2026: cold email must not stop itself): on the no-positive rule, first try to rewrite the store
 * message (src/store-rewrite.ts). When it rewrote, sending carries on with the new copy and Nolan gets one note; when it
 * could not, the stop below applies as before.
 */
export async function governorTick(db: Db, alert: AlertFn, now: Date, env: NodeJS.ProcessEnv = process.env, rewrite?: (reason: string) => Promise<string | null>): Promise<GovernorStop | null> {
  const stats = await governorStats(db, now, env);
  const v = governorVerdict(stats);
  if (!v) return null;
  if (v.rule === "no_positive" && rewrite) {
    let done: string | null = null;
    try {
      done = await rewrite(v.reason);
    } catch (e) {
      log("warn", "kly store-copy rewrite failed (the governor stops instead)", { error: errMsg(e) });
    }
    if (done) {
      log("info", "kly store copy rewritten instead of stopping", { summary: done });
      try {
        await alert("[Kly] Rewrote the store email (it kept sending)", `${done}\n\nWhy: ${v.reason}.\n\nNothing to do. The new emails are in KlyArm with origin "ai".`);
      } catch (e) {
        log("warn", "kly rewrite alert failed", { error: errMsg(e) });
      }
      return null;
    }
  }
  const since = resumeAfter(env) ?? new Date(0);
  const where = { kind: "governor", createdAt: { gte: since }, data: { path: ["rule"], equals: v.rule } };
  let row = await db.klyDecision.findFirst({ where, orderBy: { createdAt: "desc" }, select: { id: true, data: true } });
  if (!row) {
    await decide(db, "governor", `Stopped all cold sending: ${v.reason}.`, { rule: v.rule, alerted: false });
    row = await db.klyDecision.findFirst({ where, orderBy: { createdAt: "desc" }, select: { id: true, data: true } });
  }
  const data = (row?.data ?? {}) as Record<string, unknown>;
  // Rows from before this change have no "alerted" field: they were emailed.
  if (row && data.alerted === false) {
    const subject = v.rule === "no_positive" ? "[Kly] Cold email stopped: the message needs rewriting" : `[Kly] Cold email stopped: ${v.rule}`;
    try {
      await alert(subject, `Kly stopped all cold sending at ${now.toISOString()}: ${v.reason}.\n\nTo resume: ${resumeStep(v.rule)}.\n\nWarm-up, replies, bounces and unsubscribes keep being processed.`);
      await db.klyDecision.update({ where: { id: row.id }, data: { data: { ...data, alerted: true } as Prisma.InputJsonValue } });
    } catch (e) {
      log("warn", "kly governor alert failed (retried next tick)", { rule: v.rule, error: errMsg(e) });
    }
  }
  return { ...v, status: governorStatus(v, stats) };
}

/** The stop reason only (null = send). */
export async function governorCheck(db: Db, alert: AlertFn, now: Date, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  return (await governorTick(db, alert, now, env))?.reason ?? null;
}
