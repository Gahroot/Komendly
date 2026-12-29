// A Studio turn must never leave the chat locked. Three ways one gets stuck, one function that unlocks it:
// - the worker restarted too often: queue.ts recoverStaleJobs/recoverOrphanedJobs set the job 'dead' in SQL, the runner's onDead never ran;
// - the engine was frozen for hours (30 Nov, 5h) and the turn waited in the queue with the chat showing "working";
// - the handler died without writing its message.
// failStudioTurn turns the message + session into a clear failed state (the composer unlocks, the chat offers "Make it again").
// Never writes "Nothing was charged" over a delivered video: a render row means the charge was taken, so the turn is finished instead.
import type { Db } from "../db";
import { log } from "../log";
import { retryAutopilotTurn } from "../jobs/autopilot-retry";
import { friendlyError } from "./failure";
import { isLatestReply } from "./turn-order";

const ACTIVE = ["queued", "streaming"];

/** A turn that has waited this long (since its reply was created) is not run any more; autopilot's weekly video waits longer (lowest priority). */
export function studioTurnMaxAgeMs(autopilot: boolean, env: NodeJS.ProcessEnv = process.env): number {
  const own = Number(autopilot ? env.STUDIO_AUTOPILOT_MAX_AGE_MS : env.STUDIO_TURN_MAX_AGE_MS);
  if (own > 0) return own;
  // Turns run up to 40 min and 2 at a time: a short queue of new videos can wait over an hour without anything being stuck.
  return autopilot ? 3 * 3600_000 : 2 * 3600_000;
}

/**
 * Absolute backstop from when the reply was sent: past this it is closed whatever its job is doing (no charge, "Make it again").
 * Wide enough for a wait in line plus two full attempts; the normal limits below close almost everything long before.
 */
export function studioTurnDeadlineMs(autopilot: boolean, env: NodeJS.ProcessEnv = process.env): number {
  const own = Number(autopilot ? env.STUDIO_AUTOPILOT_DEADLINE_MS : env.STUDIO_TURN_DEADLINE_MS);
  if (own > 0) return own;
  return autopilot ? 10 * 3600_000 : 6 * 3600_000;
}

/**
 * How long one attempt may run, counted from when that attempt started (a turn restarted by a deploy gets its full time,
 * 12 Dec: counting from the send closed Kodiak's re-run after 68 min). The turn's own timer (STUDIO_TURN_TIMEOUT_MS) ends a
 * normal run first; this catches a handler that never came back.
 */
export function studioAttemptLimitMs(env: NodeJS.ProcessEnv = process.env): number {
  return (Number(env.STUDIO_TURN_TIMEOUT_MS) || 40 * 60_000) + 20 * 60_000;
}

/** When the job's current attempt started (written by the turn handler), else null. */
export function attemptStartOf(payload: unknown): Date | null {
  const v = (payload as { attemptStartedAt?: unknown } | null)?.attemptStartedAt;
  const d = typeof v === "string" ? new Date(v) : null;
  return d && Number.isFinite(d.getTime()) ? d : null;
}

/** A turn interrupted this many times by worker restarts is closed instead of tried again (the 3rd start would be the same gamble). */
export const STUDIO_MAX_RESTARTS = 2;

export function restartsOf(payload: unknown): number {
  const n = Number((payload as { restarts?: unknown } | null)?.restarts ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export type FailResult = "failed" | "delivered" | "skipped";

/**
 * Close one active reply. `delivered`: it already has a video (the worker died after charging): marked done, not failed.
 * `failed`: message -> error with the plain sentence, session -> error (only if this is the latest reply), job cancelled so
 * it can't start later, and the Monday video gets its one automatic retry.
 */
export async function failStudioTurn(db: Db, o: { sessionId: string; assistantMessageId: string; code: "interrupted" | "stale" | "overdue"; note: string; now: Date; retryAutopilot?: boolean }): Promise<FailResult> {
  const m = await db.studioMessage.findUnique({ where: { id: o.assistantMessageId }, select: { status: true, jobId: true, content: true } });
  if (!m || !ACTIVE.includes(m.status)) return "skipped";
  const latest = await isLatestReply(db, o.sessionId, o.assistantMessageId).catch(() => true);
  const render = await db.studioRender.findFirst({ where: { messageId: o.assistantMessageId }, select: { id: true } });
  if (render) {
    const u = await db.studioMessage.updateMany({ where: { id: o.assistantMessageId, status: { in: ACTIVE } }, data: { status: "done", content: m.content || "Here's your video.", attachments: [{ renderId: render.id }] } });
    if (u.count !== 1) return "skipped";
    if (latest) await db.studioSession.updateMany({ where: { id: o.sessionId, status: { in: ["queued", "working"] } }, data: { status: "idle", lastActivityAt: o.now } });
    await db.studioEvent.createMany({ data: [{ sessionId: o.sessionId, messageId: o.assistantMessageId, type: "done", data: { messageId: o.assistantMessageId } }] });
    return "delivered";
  }
  const message = friendlyError(o.code);
  const u = await db.studioMessage.updateMany({ where: { id: o.assistantMessageId, status: { in: ACTIVE } }, data: { status: "error", content: message, error: `${o.code}: ${o.note}`.slice(0, 500) } });
  if (u.count !== 1) return "skipped";
  if (m.jobId) await db.adJob.updateMany({ where: { id: m.jobId, status: { in: ["queued", "failed"] } }, data: { status: "canceled", finishedAt: o.now, lockedBy: null, lockedAt: null, lastError: o.note.slice(0, 300) } });
  if (latest) await db.studioSession.updateMany({ where: { id: o.sessionId, status: { in: ["queued", "working"] } }, data: { status: "error", lastActivityAt: o.now } });
  await db.studioEvent.createMany({
    data: [
      { sessionId: o.sessionId, messageId: o.assistantMessageId, type: "status", data: { phase: "error", label: "Something went wrong" } },
      { sessionId: o.sessionId, messageId: o.assistantMessageId, type: "error", data: { message, code: o.code } },
      { sessionId: o.sessionId, messageId: o.assistantMessageId, type: "done", data: { messageId: o.assistantMessageId } },
    ],
  });
  log("warn", "studio turn failed by sweep", { sessionId: o.sessionId, messageId: o.assistantMessageId, code: o.code, note: o.note });
  if (o.retryAutopilot !== false && latest) {
    const r = await retryAutopilotTurn(db, o.sessionId, o.now).catch((e: unknown) => { log("warn", "autopilot retry failed", { sessionId: o.sessionId, error: e instanceof Error ? e.message : String(e) }); return { retried: false }; });
    if (r.retried) log("info", "autopilot video retried", { sessionId: o.sessionId });
  }
  return "failed";
}

const GRACE_MS = 10 * 60_000;
const TERMINAL_GRACE_MS = 2 * 60_000;

/**
 * Every minute: replies still queued/streaming whose job is gone (dead/cancelled/finished without writing the reply), has
 * waited past its max age, ran past its attempt limit, or is past the absolute deadline.
 */
export async function sweepStuckStudioTurns(db: Db, now: Date = new Date()): Promise<number> {
  await unlockOrphanSessions(db, now);
  const msgs = await db.studioMessage.findMany({
    where: { role: "assistant", status: { in: ACTIVE }, createdAt: { lt: new Date(now.getTime() - TERMINAL_GRACE_MS) } },
    select: { id: true, sessionId: true, jobId: true, createdAt: true },
    orderBy: { createdAt: "asc" },
    take: 200,
  });
  if (msgs.length === 0) return 0;
  const jobs = await db.adJob.findMany({ where: { id: { in: msgs.flatMap((m) => (m.jobId ? [m.jobId] : [])) } }, select: { id: true, status: true, payload: true, finishedAt: true } });
  const byId = new Map(jobs.map((j) => [j.id, j]));
  let n = 0;
  for (const m of msgs) {
    const job = m.jobId ? byId.get(m.jobId) : undefined;
    const age = now.getTime() - m.createdAt.getTime();
    const autopilot = Boolean(job?.payload && typeof job.payload === "object" && (job.payload as Record<string, unknown>).autopilot === true);
    let why: { code: "interrupted" | "stale" | "overdue"; note: string } | null = null;
    const attemptAge = job?.status === "running" ? now.getTime() - (attemptStartOf(job.payload) ?? m.createdAt).getTime() : 0;
    if (age > studioTurnDeadlineMs(autopilot) || attemptAge > studioAttemptLimitMs()) {
      // Backstop, running included: the live worker sees the closed reply within seconds and stops.
      why = { code: job?.status === "running" ? "overdue" : "stale", note: `open ${Math.round(age / 60_000)} min, attempt ${Math.round(attemptAge / 60_000)} min (deadline)` };
    } else if (!job) {
      if (age > GRACE_MS) why = { code: "interrupted", note: "job missing" };
    } else if (job.status === "dead" || job.status === "canceled" || job.status === "succeeded") {
      if (!job.finishedAt || now.getTime() - job.finishedAt.getTime() > TERMINAL_GRACE_MS) why = { code: "interrupted", note: `job ${job.status}` };
    } else if (job.status !== "running" && age > studioTurnMaxAgeMs(autopilot)) {
      why = { code: "stale", note: `waited ${Math.round(age / 60_000)} min` };
    }
    if (!why) continue;
    const r = await failStudioTurn(db, { sessionId: m.sessionId, assistantMessageId: m.id, ...why, now }).catch((e: unknown) => {
      log("warn", "studio sweep failed", { messageId: m.id, error: e instanceof Error ? e.message : String(e) });
      return "skipped" as FailResult;
    });
    if (r !== "skipped") n++;
  }
  return n;
}

/** A chat marked queued/working with no live reply at all (the reply was finished or removed but the chat never unlocked). */
async function unlockOrphanSessions(db: Db, now: Date): Promise<void> {
  const cutoff = new Date(now.getTime() - GRACE_MS);
  const rows = await db.studioSession.findMany({ where: { status: { in: ["queued", "working"] }, lastActivityAt: { lt: cutoff } }, select: { id: true }, take: 100 });
  if (!rows.length) return;
  const liveRows = await db.studioMessage.findMany({
    where: { sessionId: { in: rows.map((r) => r.id) }, role: "assistant", status: { in: ACTIVE } },
    distinct: ["sessionId"],
    select: { sessionId: true },
  });
  const liveSet = new Set(liveRows.map((l) => l.sessionId));
  const orphanIds = rows.map((r) => r.id).filter((id) => !liveSet.has(id));
  if (orphanIds.length) {
    await db.studioSession.updateMany({ where: { id: { in: orphanIds }, status: { in: ["queued", "working"] } }, data: { status: "error", lastActivityAt: now } });
  }
}
