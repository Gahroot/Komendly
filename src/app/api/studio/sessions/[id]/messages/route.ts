import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/ads/abuse";
import { getBalance } from "@/lib/ads/credits";
import { PRIORITY } from "@/lib/ads/run";
import { AdsHttpError, adsErrorResponse, isPaidWorkspace } from "@/lib/ads/workspace";
import { canRetryStudioTurn, canStartStudioTurn, queuedAttachments, STUDIO_QUEUE_MAX, studioDeliveredTurns, STUDIO_TURN_JOB_TYPE, STUDIO_UPLOAD_LIMITS, StudioTurnPayloadSchema, type StudioTurnPayload } from "@/lib/studio/contracts";
import { freshAutopilotMessage } from "@/lib/studio/retry-server";
import { messageView, requireStudioSession, sessionSummary } from "@/lib/studio/server";
import { trackAdsEvent } from "@/lib/ads/events";
import { concurrentLimit, isUnlimitedPlan, UNLIMITED_BUSY_MESSAGE } from "@/lib/ads/billing-config";
import { forwardStudioFirstRender } from "@/lib/studio/analytics";
import { CAPTAIN_TURN_JOB_TYPE, CaptainTurnPayloadSchema } from "@/lib/captain/contracts";
import { routesToCaptain } from "@/lib/captain/server";

type Ctx = { params: Promise<{ id: string }> };

const Body = z
  .object({
    content: z.string().trim().min(1).max(8000).optional(),
    uploadIds: z.array(z.string().min(1).max(64)).max(STUDIO_UPLOAD_LIMITS.maxFilesPerMessage).default([]),
    /** "Make it again": redo the original request after a failed or stopped attempt (no second copy of the user's message). */
    retry: z.boolean().optional(),
    /** The chat page: when Ozzy is busy, keep the message for him instead of a 409 (the CLI and MCP keep the 409 they know). */
    whileBusy: z.boolean().optional(),
  })
  .refine((b) => b.retry === true || Boolean(b.content), { message: "content required" });

const TURNS_PER_HOUR = 60;

/** Send a chat message: gate, then ONE transaction for user msg + queued assistant msg + studio_turn job. */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const { user, workspace, session } = await requireStudioSession((await params).id);
    if (workspace.suspendedAt) throw new AdsHttpError(403, "suspended", "This workspace is suspended.");
    if (session.archivedAt) throw new AdsHttpError(409, "archived", "This chat is archived. Restore it to keep going.");
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AdsHttpError(400, "invalid_input", "Type a message for Ozzy first.");
    const retry = parsed.data.retry === true;
    const content = parsed.data.content ?? "";
    const uploadIds = retry ? [] : [...new Set(parsed.data.uploadIds)];
    // Ozzy's own weekly video is included in the plan: it never needs credits, so a failed one can always be made again.
    const autopilot = session.autopilotWeek !== null;
    const busy = session.status === "queued" || session.status === "working";
    const mayQueue = busy && parsed.data.whileBusy === true && !retry && Boolean(content);
    if (busy && !mayQueue) throw new AdsHttpError(409, "busy", "Ozzy is still working on the last message.");
    if (!(await rateLimit(`studio-turns:${user.id}`, TURNS_PER_HOUR, 3600))) throw new AdsHttpError(429, "rate_limited", "That's a lot of messages this hour. Give Ozzy a breather and try again soon.");

    // Sent while Ozzy works: a running video turn reads it within a second or two (engine/src/studio/queued.ts); otherwise it is next.
    if (mayQueue) {
      if (uploadIds.length > 0) {
        const ok = await prisma.studioUpload.count({ where: { id: { in: uploadIds }, workspaceId: workspace.id, status: { in: ["uploaded", "ready"] } } });
        if (ok !== uploadIds.length) throw new AdsHttpError(400, "upload_not_ready", "One of your files hasn't finished uploading yet.");
      }
      const captain = await routesToCaptain({ user, workspace, hasText: true, uploads: uploadIds.length, retry: false, authorization: request.headers.get("authorization"), sessionId: session.id });
      const queued = await prisma.$transaction(async (tx) => {
        // Holds the chat's row while the message is written: the turn can't end in between and leave it unread.
        const held = await tx.studioSession.updateMany({ where: { id: session.id, status: { in: ["queued", "working"] } }, data: { lastActivityAt: new Date() } });
        if (held.count !== 1) return null;
        if ((await tx.studioMessage.count({ where: { sessionId: session.id, role: "user", status: "queued" } })) >= STUDIO_QUEUE_MAX) throw new AdsHttpError(409, "busy", "That's a lot at once. Give Ozzy a moment to read what you sent.");
        const row = await tx.studioMessage.create({ data: { sessionId: session.id, role: "user", content, status: "queued", attachments: queuedAttachments(uploadIds, { route: captain ? "captain" : "studio", userId: user.id }) } });
        if (uploadIds.length > 0) await tx.studioUpload.updateMany({ where: { id: { in: uploadIds }, workspaceId: workspace.id, sessionId: null }, data: { sessionId: session.id } });
        return { row, session: await tx.studioSession.findUniqueOrThrow({ where: { id: session.id } }) };
      });
      if (queued) {
        await trackAdsEvent("studio_message_sent", { workspaceId: workspace.id, userId: user.id, props: { sessionId: session.id, uploads: uploadIds.length, whileBusy: true } });
        return NextResponse.json({ userMessage: messageView(queued.row), session: sessionSummary(queued.session) }, { status: 201 });
      }
      // He finished in that moment: it goes the normal way below.
    }

    // Captain Ozzy (flag on, owner signed in by cookie, plain text): one Captain turn answers. It reads and talks for free;
    // video work it hands to the Studio turn goes through the credit gate in the engine.
    if (await routesToCaptain({ user, workspace, hasText: Boolean(content), uploads: uploadIds.length, retry, authorization: request.headers.get("authorization"), sessionId: session.id })) {
      const result = await prisma.$transaction(async (tx) => {
        const claimed = await tx.studioSession.updateMany({
          where: { id: session.id, status: { notIn: ["queued", "working"] } },
          data: { status: "queued", lastActivityAt: new Date() },
        });
        if (claimed.count !== 1) throw new AdsHttpError(409, "busy", "Ozzy is still working on the last message.");
        const userMessage = await tx.studioMessage.create({ data: { sessionId: session.id, role: "user", content, attachments: [], status: "done" } });
        const assistant = await tx.studioMessage.create({ data: { sessionId: session.id, role: "assistant", status: "queued" } });
        const payload = CaptainTurnPayloadSchema.parse({ sessionId: session.id, userMessageId: userMessage.id, assistantMessageId: assistant.id, userId: user.id });
        const job = await tx.adJob.create({
          data: { type: CAPTAIN_TURN_JOB_TYPE, workspaceId: workspace.id, payload, priority: isPaidWorkspace(workspace) ? PRIORITY.paid : PRIORITY.trial, maxAttempts: 2 },
        });
        const assistantWithJob = await tx.studioMessage.update({ where: { id: assistant.id }, data: { jobId: job.id } });
        const s = await tx.studioSession.findUniqueOrThrow({ where: { id: session.id } });
        return { userMessage, assistant: assistantWithJob, session: s };
      });
      await trackAdsEvent("studio_message_sent", { workspaceId: workspace.id, userId: user.id, props: { sessionId: session.id, uploads: 0, captain: true } });
      return NextResponse.json({ userMessage: messageView(result.userMessage), assistantMessage: messageView(result.assistant), session: sessionSummary(result.session) }, { status: 201 });
    }

    if (uploadIds.length > 0) {
      const ok = await prisma.studioUpload.count({ where: { id: { in: uploadIds }, workspaceId: workspace.id, status: { in: ["uploaded", "ready"] } } });
      if (ok !== uploadIds.length) throw new AdsHttpError(400, "upload_not_ready", "One of your files hasn't finished uploading yet.");
    }

    const paid = isPaidWorkspace(workspace);
    // Unlimited plan: Studio costs 0 credits; fair use = one Studio turn in progress per workspace.
    const unlimited = isUnlimitedPlan(workspace);
    // Autopilot's weekly video runs on spare capacity and never makes the member wait.
    const busyElsewhere = { workspaceId: workspace.id, id: { not: session.id }, status: { in: ["queued", "working"] }, autopilotWeek: null };
    if (unlimited && (await prisma.studioSession.count({ where: busyElsewhere })) >= concurrentLimit(workspace, user)) throw new AdsHttpError(409, "busy", UNLIMITED_BUSY_MESSAGE);
    // Pricing counts delivered turns: a reply that delivered several videos (A/B, ratios) is one video.
    const [balance, priorRenders] = await Promise.all([getBalance(workspace.id), prisma.studioRender.findMany({ where: { sessionId: session.id }, select: { messageId: true } }).then(studioDeliveredTurns)]);
    const gate = autopilot ? ({ ok: true } as const) : canStartStudioTurn({ priorRenders, sessionFree: session.freeVideo, freeVideosLeft: workspace.studioFreeVideos, balance, isPaidWorkspace: paid, unlimited });
    if (!gate.ok) {
      await trackAdsEvent("studio_paywall_shown", { workspaceId: workspace.id, userId: user.id, props: { code: gate.code, sessionId: session.id, neededCredits: gate.neededCredits } });
      return NextResponse.json({ error: "You need credits for this one.", code: gate.code, neededCredits: gate.neededCredits }, { status: 402 });
    }

    // Retry: the original request is reused (same user message, new reply), so the chat never shows it twice.
    let source: { userId: string; content: string; lastJobId: string | null } | null = null;
    if (retry) {
      const [lastUser, lastReply] = await Promise.all([
        prisma.studioMessage.findFirst({ where: { sessionId: session.id, role: "user", status: { not: "queued" } }, orderBy: { createdAt: "desc" } }),
        prisma.studioMessage.findFirst({ where: { sessionId: session.id, role: "assistant" }, orderBy: { createdAt: "desc" } }),
      ]);
      if (!lastUser || !lastReply || !canRetryStudioTurn({ replyStatus: lastReply.status, autopilot, renders: priorRenders })) throw new AdsHttpError(409, "nothing_to_retry", "There's nothing to make again right now.");
      // The Monday video is rebuilt from today's data: never resend text that names a date that has passed.
      const fresh = autopilot ? await freshAutopilotMessage(workspace.id, new Date()) : null;
      source = { userId: lastUser.id, content: fresh?.content ?? lastUser.content, lastJobId: lastReply.jobId };
    }
    const oldPayload = source?.lastJobId ? StudioTurnPayloadSchema.safeParse((await prisma.adJob.findUnique({ where: { id: source.lastJobId }, select: { payload: true } }))?.payload) : null;

    const result = await prisma.$transaction(async (tx) => {
      // Claim the session for this turn (guards double-send races).
      const claimed = await tx.studioSession.updateMany({
        where: { id: session.id, status: { notIn: ["queued", "working"] } },
        data: { status: "queued", lastActivityAt: new Date() },
      });
      if (claimed.count !== 1) throw new AdsHttpError(409, "busy", "Ozzy is still working on the last message.");
      if (unlimited && (await tx.studioSession.count({ where: busyElsewhere })) >= concurrentLimit(workspace, user)) throw new AdsHttpError(409, "busy", UNLIMITED_BUSY_MESSAGE);
      const userMessage = source
        ? await tx.studioMessage.update({ where: { id: source.userId }, data: { content: source.content } })
        : await tx.studioMessage.create({
            data: { sessionId: session.id, role: "user", content, attachments: uploadIds.map((uploadId) => ({ uploadId })), status: "done" },
          });
      const assistant = await tx.studioMessage.create({ data: { sessionId: session.id, role: "assistant", status: "queued" } });
      const launch = oldPayload?.success ? oldPayload.data.launch : undefined;
      const payload: StudioTurnPayload = { sessionId: session.id, userMessageId: userMessage.id, assistantMessageId: assistant.id, ...(launch ? { launch } : {}) };
      const job = await tx.adJob.create({
        data: { type: STUDIO_TURN_JOB_TYPE, workspaceId: workspace.id, payload: { ...payload, ...(autopilot ? { autopilot: true } : {}) }, priority: paid ? PRIORITY.paid : PRIORITY.trial, maxAttempts: 2 },
      });
      const assistantWithJob = await tx.studioMessage.update({ where: { id: assistant.id }, data: { jobId: job.id } });
      if (uploadIds.length > 0) await tx.studioUpload.updateMany({ where: { id: { in: uploadIds }, workspaceId: workspace.id, sessionId: null }, data: { sessionId: session.id } });
      const s = await tx.studioSession.findUniqueOrThrow({ where: { id: session.id } });
      return { userMessage, assistant: assistantWithJob, session: s };
    });

    const turn = await prisma.studioMessage.count({ where: { sessionId: session.id, role: "user" } });
    await trackAdsEvent("studio_message_sent", { workspaceId: workspace.id, userId: user.id, props: { turn, uploads: uploadIds.length, sessionId: session.id, ...(retry ? { retry: true } : {}) } });
    await forwardStudioFirstRender(workspace.id, user.id);
    return NextResponse.json(
      { userMessage: messageView(result.userMessage), assistantMessage: messageView(result.assistant), session: sessionSummary(result.session) },
      { status: 201 },
    );
  } catch (error) {
    return adsErrorResponse(error);
  }
}
