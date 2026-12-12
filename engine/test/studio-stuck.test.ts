// Dev DB (skipped without DATABASE_URL). A Studio chat stuck "working" must unlock; an old queued turn must not run later.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { friendlyError, errorReply } from "../src/studio/failure";
import { attemptStartOf, restartsOf, STUDIO_MAX_RESTARTS, studioAttemptLimitMs, studioTurnDeadlineMs, studioTurnMaxAgeMs } from "../src/studio/stuck";

describe("failure copy", () => {
  it("is one sentence and says 'Nothing was charged' for failures with no video", () => {
    for (const c of ["timeout", "render", "delivery", "interrupted", "stale", "failed", "no_login"]) {
      const t = errorReply(c, "Your video is ready!");
      expect(t).toBe(friendlyError(c));
      expect(t).not.toContain("ready");
      expect(t).toContain("Nothing was charged.");
      expect(t.match(/\./g)?.length).toBeLessThanOrEqual(2); // cause + "Nothing was charged."
    }
    expect(friendlyError("cancelled")).not.toContain("charged");
  });
  it("deadline: every reply has a hard end (3 h by default), configurable; restarts are read defensively", () => {
    expect(studioTurnDeadlineMs(false, {})).toBe(6 * 3600_000);
    expect(studioTurnDeadlineMs(true, {})).toBeGreaterThan(studioTurnDeadlineMs(false, {}));
    expect(studioTurnDeadlineMs(false, { STUDIO_TURN_DEADLINE_MS: "5000" })).toBe(5000);
    expect(studioAttemptLimitMs({ STUDIO_TURN_TIMEOUT_MS: "7200000" })).toBe(140 * 60_000);
    expect(attemptStartOf({ attemptStartedAt: "2026-12-12T20:23:41.000Z" })?.toISOString()).toBe("2026-12-12T20:23:41.000Z");
    expect(attemptStartOf({ attemptStartedAt: "nope" })).toBeNull();
    expect(attemptStartOf(null)).toBeNull();
    expect(restartsOf({ restarts: 2 })).toBe(2);
    expect(restartsOf({ restarts: "x" })).toBe(0);
    expect(restartsOf(null)).toBe(0);
    expect(STUDIO_MAX_RESTARTS).toBe(2);
    expect(friendlyError("overdue")).toContain("Nothing was charged.");
  });
  it("age limits: autopilot waits longer than a customer turn", () => {
    expect(studioTurnMaxAgeMs(false, {})).toBeLessThan(studioTurnMaxAgeMs(true, {}));
    expect(studioTurnMaxAgeMs(false, { STUDIO_TURN_MAX_AGE_MS: "1000" })).toBe(1000);
  });
});

const hasDb = Boolean(process.env.DATABASE_URL);
describe.skipIf(!hasDb)("stuck studio turns (dev DB)", async () => {
  const { PrismaClient } = await import("@prisma/client");
  const { sweepStuckStudioTurns } = await import("../src/studio/stuck");
  const { retryAutopilotTurn } = await import("../src/jobs/autopilot-retry");
  const { createStudioTurnHandler } = await import("../src/studio/turn");
  const db = new PrismaClient();
  const tag = `stuck-${process.pid}-${Date.now()}`;
  const now = new Date();
  const minAgo = (m: number) => new Date(now.getTime() - m * 60_000);
  let wsId = "";
  let userId = "";

  beforeAll(async () => {
    const user = await db.user.create({ data: { email: `${tag}@test.invalid`, passwordHash: "x" } });
    userId = user.id;
    wsId = (await db.adsWorkspace.create({ data: { name: tag, ownerId: user.id, creditBalance: 0 } })).id;
  });
  afterAll(async () => {
    await db.adJob.deleteMany({ where: { workspaceId: wsId } });
    await db.studioSession.deleteMany({ where: { workspaceId: wsId } });
    await db.adsEvent.deleteMany({ where: { workspaceId: wsId } });
    await db.adsWorkspace.deleteMany({ where: { id: wsId } });
    await db.user.deleteMany({ where: { id: userId } });
    await db.$disconnect();
  });

  async function chat(o: { jobStatus: "dead" | "queued" | "running"; ageMin: number; autopilotWeek?: string; withRender?: boolean; restarts?: number }) {
    const session = await db.studioSession.create({ data: { workspaceId: wsId, userId, title: tag, status: "working", model: "m", thinking: "high", ...(o.autopilotWeek ? { autopilotWeek: o.autopilotWeek } : {}) } });
    const user = await db.studioMessage.create({ data: { sessionId: session.id, role: "user", content: "Coming up: Cyber Monday today", status: "done", createdAt: minAgo(o.ageMin) } });
    const asst = await db.studioMessage.create({ data: { sessionId: session.id, role: "assistant", status: "streaming", createdAt: minAgo(o.ageMin) } });
    const job = await db.adJob.create({ data: { type: "studio_turn", workspaceId: wsId, status: o.jobStatus, finishedAt: o.jobStatus === "dead" ? minAgo(o.ageMin - 1) : null, payload: { sessionId: session.id, userMessageId: user.id, assistantMessageId: asst.id, ...(o.autopilotWeek ? { autopilot: true } : {}), ...(o.restarts ? { restarts: o.restarts } : {}) } } });
    await db.studioMessage.update({ where: { id: asst.id }, data: { jobId: job.id } });
    if (o.withRender) await db.studioRender.create({ data: { sessionId: session.id, messageId: asst.id, workspaceId: wsId, version: 1, key: "k", ratio: "9:16", seconds: 15, width: 1080, height: 1920 } as never });
    return { session, user, asst, job };
  }

  it("a dead studio_turn job unlocks the chat with the plain message", async () => {
    const c = await chat({ jobStatus: "dead", ageMin: 30 });
    await sweepStuckStudioTurns(db, now);
    const m = await db.studioMessage.findUniqueOrThrow({ where: { id: c.asst.id } });
    const s = await db.studioSession.findUniqueOrThrow({ where: { id: c.session.id } });
    expect(m.status).toBe("error");
    expect(m.content).toBe(friendlyError("interrupted"));
    expect(s.status).toBe("error");
  });

  it("an over-age queued turn is failed; a young queued one is left alone", async () => {
    const old = await chat({ jobStatus: "queued", ageMin: 5 * 60 });
    const young = await chat({ jobStatus: "queued", ageMin: 5 });
    await sweepStuckStudioTurns(db, now);
    expect((await db.studioMessage.findUniqueOrThrow({ where: { id: old.asst.id } })).status).toBe("error");
    expect((await db.adJob.findUniqueOrThrow({ where: { id: old.job.id } })).status).toBe("canceled");
    expect((await db.studioMessage.findUniqueOrThrow({ where: { id: young.asst.id } })).status).toBe("streaming");
  });

  it("a running job is not swept before the deadline", async () => {
    const c = await chat({ jobStatus: "running", ageMin: 30 });
    await sweepStuckStudioTurns(db, now);
    expect((await db.studioMessage.findUniqueOrThrow({ where: { id: c.asst.id } })).status).toBe("streaming");
  });

  it("a restarted turn is timed from its new start, not from the send (12 Dec: Kodiak's re-run was cut at 68 min)", async () => {
    const c = await chat({ jobStatus: "running", ageMin: 4 * 60 });
    await db.adJob.update({ where: { id: c.job.id }, data: { payload: { ...(c.job.payload as object), attemptStartedAt: minAgo(30).toISOString() } } });
    await sweepStuckStudioTurns(db, now);
    expect((await db.studioMessage.findUniqueOrThrow({ where: { id: c.asst.id } })).status).toBe("streaming");
  });

  it("past the deadline every reply closes, running included (12 Dec: a restarted turn showed 'ready' for over an hour)", async () => {
    const c = await chat({ jobStatus: "running", ageMin: 7 * 60 });
    await sweepStuckStudioTurns(db, now);
    const m = await db.studioMessage.findUniqueOrThrow({ where: { id: c.asst.id } });
    expect(m.status).toBe("error");
    expect(m.content).toBe(friendlyError("overdue"));
    expect((await db.studioSession.findUniqueOrThrow({ where: { id: c.session.id } })).status).toBe("error");
  });

  it("a turn cut off by restarts twice is closed when it comes back, never started a third time", async () => {
    const c = await chat({ jobStatus: "queued", ageMin: 20, restarts: 2 });
    await db.studioMessage.update({ where: { id: c.asst.id }, data: { status: "queued" } });
    const handler = createStudioTurnHandler();
    const res = await handler({ db, job: { id: c.job.id, payload: { sessionId: c.session.id, userMessageId: c.user.id, assistantMessageId: c.asst.id, restarts: 2 } }, now: () => now, signal: new AbortController().signal, usage: [] } as never);
    expect(res).toMatchObject({ skipped: "restarted" });
    const m = await db.studioMessage.findUniqueOrThrow({ where: { id: c.asst.id } });
    expect(m.status).toBe("error");
    expect(m.content).toBe(friendlyError("interrupted"));
  });

  it("a turn that already delivered a video is finished, never marked 'Nothing was charged'", async () => {
    const c = await chat({ jobStatus: "dead", ageMin: 30, withRender: true });
    await sweepStuckStudioTurns(db, now);
    const m = await db.studioMessage.findUniqueOrThrow({ where: { id: c.asst.id } });
    expect(m.status).toBe("done");
    expect(m.content).not.toContain("Nothing was charged");
  });

  it("the old job coming back after the sweep is skipped (stale/error), never run", async () => {
    const c = await chat({ jobStatus: "dead", ageMin: 5 * 60 });
    await sweepStuckStudioTurns(db, now);
    const handler = createStudioTurnHandler();
    const res = await handler({ db, job: { id: c.job.id, payload: { sessionId: c.session.id, userMessageId: c.user.id, assistantMessageId: c.asst.id } }, now: () => now, signal: new AbortController().signal, usage: [] } as never);
    expect(res).toMatchObject({ skipped: "error" });
  });

  it("an old queued turn is skipped as stale when the sweep has not seen it yet", async () => {
    const c = await chat({ jobStatus: "queued", ageMin: 5 * 60 });
    await db.studioMessage.update({ where: { id: c.asst.id }, data: { status: "queued" } });
    const handler = createStudioTurnHandler();
    const res = await handler({ db, job: { id: c.job.id, payload: { sessionId: c.session.id, userMessageId: c.user.id, assistantMessageId: c.asst.id } }, now: () => now, signal: new AbortController().signal, usage: [] } as never);
    expect(res).toMatchObject({ skipped: "stale" });
    expect((await db.studioSession.findUniqueOrThrow({ where: { id: c.session.id } })).status).toBe("error");
  });

  it("a superseded turn (user started a newer reply) is skipped, so one chat cannot charge twice", async () => {
    const c = await chat({ jobStatus: "queued", ageMin: 1 });
    await db.studioMessage.update({ where: { id: c.asst.id }, data: { status: "queued" } });
    const u2 = await db.studioMessage.create({ data: { sessionId: c.session.id, role: "user", content: "again", status: "done" } });
    await db.studioMessage.create({ data: { sessionId: c.session.id, role: "assistant", status: "queued" } });
    const handler = createStudioTurnHandler();
    const res = await handler({ db, job: { id: c.job.id, payload: { sessionId: c.session.id, userMessageId: c.user.id, assistantMessageId: c.asst.id } }, now: () => now, signal: new AbortController().signal, usage: [] } as never).catch((e: unknown) => ({ threw: String(e) }));
    expect(u2.id).toBeTruthy();
    expect(res).toMatchObject({ skipped: "superseded" });
  });

  it("a failed Monday video gets exactly one automatic retry that reuses the same user message", async () => {
    const c = await chat({ jobStatus: "dead", ageMin: 30, autopilotWeek: `2026-W${Math.floor(Math.random() * 40) + 10}-${process.pid}` });
    await sweepStuckStudioTurns(db, now);
    const replies = await db.studioMessage.findMany({ where: { sessionId: c.session.id, role: "assistant" }, orderBy: { createdAt: "asc" } });
    expect(replies).toHaveLength(2);
    expect(replies[1]?.status).toBe("queued");
    expect((await db.studioSession.findUniqueOrThrow({ where: { id: c.session.id } })).status).toBe("queued");
    const job = await db.adJob.findUniqueOrThrow({ where: { id: replies[1]?.jobId ?? "" } });
    expect(job.payload).toMatchObject({ autopilot: true, userMessageId: c.user.id });
    // a second failure does not retry again
    expect((await retryAutopilotTurn(db, c.session.id, now)).retried).toBe(false);
  });
});
