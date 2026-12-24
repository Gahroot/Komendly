// Messages the owner sends while Ozzy is working (founder, 23 Dec: "send a message without having to hit the stop button").
// The web stores them as user messages with status "queued". A running video turn hands them to the live agent; whatever nobody
// read (the video was already rendering, or Ozzy was answering a question) becomes the next turn by itself.
import { canStartStudioTurn, queuedRouteOf, steeredAttachments, studioDeliveredTurns, STUDIO_TURN_JOB_TYPE } from "../../../src/lib/studio/contracts";
import { CAPTAIN_TURN_JOB_TYPE } from "../../../src/lib/captain/contracts";
import { concurrentLimit, isUnlimitedPlan } from "../../../src/lib/ads/billing-config";
import { isPaidWorkspace } from "../../../src/lib/ads/billing-gates";
import { withHome } from "../../../src/lib/ads/client-workspaces";
import type { Db } from "../db";
import { errMsg, log } from "../log";

const PRIORITY = { paid: 10, trial: 0 } as const; // src/lib/ads/run.ts PRIORITY (that file imports web code)

export interface QueuedMessage { id: string; content: string; attachments: unknown; createdAt: Date }

const SELECT = { id: true, content: true, attachments: true, createdAt: true } as const;

/** What the owner sent since this turn started, oldest first. */
export async function queuedMessages(db: Db, sessionId: string): Promise<QueuedMessage[]> {
  return db.studioMessage.findMany({ where: { sessionId, role: "user", status: "queued" }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: 20, select: SELECT });
}

/** The working agent has it: part of this reply from now on. False when it was taken back (Stop) or already handled. */
export async function markSteered(db: Db, m: QueuedMessage, assistantMessageId: string): Promise<boolean> {
  const u = await db.studioMessage.updateMany({ where: { id: m.id, status: "queued" }, data: { status: "done", attachments: steeredAttachments(m.attachments, assistantMessageId) as object[] } });
  return u.count === 1;
}

/** What the agent reads. The CLI adds its own "the user added this while you were working, fold it in" line in front. */
export function steerText(content: string, files: readonly string[]): string {
  return [
    content.trim(),
    ...(files.length ? [`Attached with this message: ${files.map((f) => `./uploads/${f}`).join(", ")}.`] : []),
    "[Studio note: this is about the video you are making right now, in this folder. Change course where it asks you to and still deliver the finished video this turn. If it is not about the video, say in one short line that they can ask it again once the video is done, and keep working.]",
  ].join("\n\n");
}

/**
 * Nothing is running any more but the owner sent something meanwhile: answer it now. A video chat takes everything waiting as one
 * request; Captain answers one message at a time. Safe to call at any moment (the session claim lets only one start).
 */
export async function startQueued(db: Db, sessionId: string): Promise<{ started: "studio" | "captain" | "blocked" } | null> {
  const waiting = await queuedMessages(db, sessionId);
  const last = waiting.at(-1);
  if (!last) return null;
  const session = await db.studioSession.findUnique({ where: { id: sessionId } });
  if (!session || session.archivedAt) return null;
  const route = queuedRouteOf(waiting[0]!.attachments);
  const captain = route?.route === "captain" && Boolean(route.userId);
  const take = captain ? waiting.slice(0, 1) : waiting;
  const ws = await withHome(db, await db.adsWorkspace.findUniqueOrThrow({ where: { id: session.workspaceId } }));
  if (ws.suspendedAt) return null;
  if (!captain && session.autopilotWeek === null && isUnlimitedPlan(ws)) {
    const owner = route?.userId ? await db.user.findUnique({ where: { id: route.userId }, select: { isAdmin: true } }).catch(() => null) : null;
    const active = await db.studioSession.count({ where: { workspaceId: session.workspaceId, id: { not: sessionId }, status: { in: ["queued", "working"] }, autopilotWeek: null, archivedAt: null } });
    if (active >= concurrentLimit(ws, owner)) return null;
  }
  const renders = captain ? [] : await db.studioRender.findMany({ where: { sessionId }, select: { messageId: true } });
  const gate = captain || session.autopilotWeek !== null ? ({ ok: true } as const) : canStartStudioTurn({
    priorRenders: studioDeliveredTurns(renders), sessionFree: session.freeVideo, freeVideosLeft: ws.studioFreeVideos, balance: ws.creditBalance,
    isPaidWorkspace: isPaidWorkspace(ws), unlimited: isUnlimitedPlan(ws),
  });
  const paid = isPaidWorkspace(ws);
  return db.$transaction(async (tx) => {
    const claim = await tx.studioSession.updateMany({ where: { id: sessionId, status: { notIn: ["queued", "working"] }, archivedAt: null }, data: { status: gate.ok ? "queued" : "idle", lastActivityAt: new Date() } });
    if (claim.count !== 1) return null;
    // They now read after the reply that was running when they were sent, right above their own answer (guard against clock skew).
    const lastReply = await tx.studioMessage.findFirst({ where: { sessionId, role: "assistant" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    const at = Math.max(Date.now(), (lastReply?.createdAt.getTime() ?? 0) + 1);
    let mine = 0;
    for (const [i, m] of take.entries()) {
      mine += (await tx.studioMessage.updateMany({ where: { id: m.id, status: "queued" }, data: { status: "done", createdAt: new Date(at + i), attachments: steeredAttachments(m.attachments, null) as object[] } })).count;
    }
    if (mine !== take.length) throw new Error("queued messages changed while starting them");
    const createdAt = new Date(at + take.length + 5);
    if (!gate.ok) {
      const content = `That one needs ${gate.neededCredits} credit${gate.neededCredits === 1 ? "" : "s"} and you have ${ws.creditBalance}. Nothing was started or charged. Get more credits under Plans and billing, then send it again.`;
      const note = await tx.studioMessage.create({ data: { sessionId, role: "assistant", status: "done", content, createdAt } });
      await tx.studioEvent.create({ data: { sessionId, messageId: note.id, type: "done", data: { messageId: note.id } } });
      return { started: "blocked" as const };
    }
    const reply = await tx.studioMessage.create({ data: { sessionId, role: "assistant", status: "queued", createdAt } });
    const userMessageId = take.at(-1)!.id;
    const job = await tx.adJob.create({ data: {
      type: captain ? CAPTAIN_TURN_JOB_TYPE : STUDIO_TURN_JOB_TYPE, workspaceId: session.workspaceId, maxAttempts: 2, priority: paid ? PRIORITY.paid : PRIORITY.trial,
      payload: { sessionId, userMessageId, assistantMessageId: reply.id, ...(captain ? { userId: route!.userId } : {}), ...(session.autopilotWeek !== null ? { autopilot: true } : {}) },
    } });
    await tx.studioMessage.update({ where: { id: reply.id }, data: { jobId: job.id } });
    return { started: captain ? "captain" as const : "studio" as const };
  });
}

/** After every turn, however it ended. Never fails the turn it follows. */
export async function startQueuedSafely(db: Db, sessionId: unknown): Promise<void> {
  if (typeof sessionId !== "string" || !sessionId) return;
  const r = await startQueued(db, sessionId).catch((e: unknown) => { log("warn", "queued message not started", { sessionId, error: errMsg(e) }); return null; });
  if (r) log("info", "queued message started", { sessionId, ...r });
}

/** Every minute: a message nobody picked up (the worker died between the turn's end and the hand-over). */
export async function sweepQueued(db: Db, now: Date): Promise<void> {
  const rows = await db.studioMessage.findMany({ where: { role: "user", status: "queued", createdAt: { lt: new Date(now.getTime() - 20_000), gt: new Date(now.getTime() - 24 * 3600_000) }, session: { status: { notIn: ["queued", "working"] } } }, select: { sessionId: true }, distinct: ["sessionId"], take: 50 });
  for (const r of rows) await startQueuedSafely(db, r.sessionId);
}
