// Ozzy Autopilot weekly video: fresh prompt at run time + the one automatic retry.
// The stored user message of an autopilot session is only a placeholder: it names "Cyber Monday today" the day it was made.
// Every run (first, retried or retried by the owner) rebuilds it from CURRENT data before the turn starts.
import { AUTOPILOT_VIDEO_PRIORITY, autopilotSettings, steeredFocus } from "../../../src/lib/ads/autopilot";
import { STUDIO_TURN_JOB_TYPE, type StudioTurnPayload } from "../../../src/lib/studio/contracts";
import type { Db } from "../db";
import { errMsg, log } from "../log";
import { buildAutopilotMessage, type AutopilotMessage } from "./autopilot-video";
import { loadEvidenceFocus } from "./weekly";

/** This week's message from the workspace's current brand, focus (owner's, else the evidence-based one), uploads and calendar. */
export async function freshAutopilotMessage(db: Db, workspaceId: string, now: Date): Promise<AutopilotMessage | null> {
  const ap = autopilotSettings(await db.adsAutopilot.findUnique({ where: { workspaceId } }));
  const evidence = ap.focus ? null : await loadEvidenceFocus(db, workspaceId, now).catch((e: unknown) => {
    log("warn", "evidence focus failed", { workspaceId, error: errMsg(e) });
    return null;
  });
  return buildAutopilotMessage(db, workspaceId, { focus: steeredFocus(ap.focus, evidence).focus, tz: ap.timezone, now });
}

/**
 * The Monday video failed: make it ONE more time, automatically. Only when the session has exactly one reply (the failed one)
 * and no video yet; the new reply + job reuse the same user message, whose text is rebuilt when the job starts.
 * The session is claimed first (status -> queued) so two ticks can't both retry.
 */
export async function retryAutopilotTurn(db: Db, sessionId: string, now: Date): Promise<{ retried: boolean; jobId?: string }> {
  const session = await db.studioSession.findUnique({ where: { id: sessionId }, select: { id: true, workspaceId: true, autopilotWeek: true } });
  if (!session || session.autopilotWeek === null) return { retried: false };
  const [replies, renders, user] = await Promise.all([
    db.studioMessage.count({ where: { sessionId, role: "assistant" } }),
    db.studioRender.count({ where: { sessionId } }),
    db.studioMessage.findFirst({ where: { sessionId, role: "user" }, orderBy: { createdAt: "asc" }, select: { id: true } }),
  ]);
  if (replies !== 1 || renders > 0 || !user) return { retried: false };
  return db.$transaction(async (tx) => {
    const claimed = await tx.studioSession.updateMany({ where: { id: sessionId, status: { notIn: ["queued", "working"] } }, data: { status: "queued", lastActivityAt: now } });
    if (claimed.count !== 1) return { retried: false };
    const assistant = await tx.studioMessage.create({ data: { sessionId, role: "assistant", status: "queued" }, select: { id: true } });
    const payload: StudioTurnPayload = { sessionId, userMessageId: user.id, assistantMessageId: assistant.id };
    const job = await tx.adJob.create({ data: { type: STUDIO_TURN_JOB_TYPE, workspaceId: session.workspaceId, payload: { ...payload, autopilot: true }, priority: AUTOPILOT_VIDEO_PRIORITY, maxAttempts: 2 }, select: { id: true } });
    await tx.studioMessage.update({ where: { id: assistant.id }, data: { jobId: job.id } });
    await tx.adsEvent.create({ data: { name: "autopilot_video_retried", workspaceId: session.workspaceId, props: { week: session.autopilotWeek, sessionId } } });
    return { retried: true, jobId: job.id };
  });
}
