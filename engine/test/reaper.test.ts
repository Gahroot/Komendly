// Runs against the dev DB from ../.env.local (skipped when DATABASE_URL is absent). Scoped to its own workspace.
// Isolation: test-only job types (never claimed) and ages far below production reaper thresholds
// (24h / 2h), so a live worker's hourly reaper never touches these runs.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

function loadEnv(): void {
  try {
    for (const line of readFileSync(new URL("../../.env.local", import.meta.url), "utf8").split("\n")) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
      if (m?.[1] && process.env[m[1]] === undefined) process.env[m[1]] = m[2]?.replace(/^"|"$/g, "");
    }
  } catch {
    /* no env file */
  }
}
loadEnv();
const hasDb = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDb)("reapOrphans (dev DB)", async () => {
  const { PrismaClient } = await import("@prisma/client");
  const { reapOrphans } = await import("../src/queue/reaper");
  const db = new PrismaClient();
  const tag = `reaper-${process.pid}-${Date.now()}`;
  const now = new Date();
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000);
  let wsId = "";
  let userId = "";

  beforeAll(async () => {
    const user = await db.user.create({ data: { email: `${tag}@test.invalid`, passwordHash: "x" } });
    userId = user.id;
    const ws = await db.adsWorkspace.create({ data: { name: tag, ownerId: user.id, creditBalance: 0 } });
    wsId = ws.id;
  });
  afterAll(async () => {
    await db.creditLedger.deleteMany({ where: { workspaceId: wsId } });
    await db.adsEvent.deleteMany({ where: { workspaceId: wsId } });
    await db.adsWorkspace.deleteMany({ where: { id: wsId } });
    await db.user.deleteMany({ where: { id: userId } });
    await db.$disconnect();
  });

  const ad = (runId: string, index: number, status: "ready" | "rendering" | "planned") => ({
    runId, workspaceId: wsId, index, status, kind: "static" as const, awareness: "problem_aware" as const, angle: "a", hook: "h", headline: "x",
  });

  it("cancels orphaned jobs and finalizes stuck runs with credits released", async () => {
    const base = { workspaceId: wsId, userId, url: "https://example.org/" };
    const failed = await db.adRun.create({ data: { ...base, status: "failed" } });
    const old = await db.adRun.create({ data: { ...base, status: "completed", createdAt: hoursAgo(0.5) } });
    const live = await db.adRun.create({ data: { ...base, status: "generating", confirmedAt: now, creditsReserved: 2 } });
    const stuck = await db.adRun.create({ data: { ...base, status: "generating", confirmedAt: hoursAgo(0.2), creditsReserved: 2, ratios: ["1:1"] } });
    await db.creditLedger.create({ data: { workspaceId: wsId, delta: -2, balanceAfter: 0, reason: "reserve", runId: stuck.id } });
    await db.ad.createMany({ data: [ad(stuck.id, 0, "ready"), ad(stuck.id, 1, "rendering")] });
    // Stuck = no pending work left (its render died without failing the ad); `waiting` still has a queued job (outage backlog).
    const waiting = await db.adRun.create({ data: { ...base, status: "generating", confirmedAt: hoursAgo(0.2), creditsReserved: 2, ratios: ["1:1"] } });
    await db.ad.createMany({ data: [ad(waiting.id, 0, "planned")] });
    const job = (runId: string, status: "queued" | "failed" | "running" | "dead") => db.adJob.create({ data: { type: `test_${tag}`, runId, workspaceId: wsId, status } });
    const [jFailed, jOld, jLive, jStuck] = await Promise.all([job(failed.id, "queued"), job(old.id, "failed"), job(live.id, "queued"), job(stuck.id, "dead")]);
    const jWaiting = await job(waiting.id, "queued");
    // jOld is as old as its run (left over); jFresh is new work on that old run (QC revision / make-good): kept.
    await db.adJob.update({ where: { id: jOld.id }, data: { createdAt: hoursAgo(0.5) } });
    const jFresh = await job(old.id, "queued");

    const res = await reapOrphans(db, { now, maxRunAgeHours: 0.25, stuckRunHours: 0.1, onlyWorkspaceIds: [wsId] });
    expect(res.finalizedRuns).toBe(1);

    const status = async (id: string) => (await db.adJob.findUniqueOrThrow({ where: { id } })).status;
    expect(await status(jFailed.id)).toBe("canceled");
    expect(await status(jOld.id)).toBe("canceled");
    expect(await status(jStuck.id)).toBe("dead");
    expect(await status(jWaiting.id)).toBe("queued");
    const w = await db.adRun.findUniqueOrThrow({ where: { id: waiting.id } });
    expect(w.status).toBe("generating");
    expect(await db.creditLedger.count({ where: { runId: waiting.id, reason: "release" } })).toBe(0);
    expect(await status(jLive.id)).toBe("queued");
    expect(await status(jFresh.id)).toBe("queued");

    const s = await db.adRun.findUniqueOrThrow({ where: { id: stuck.id } });
    expect(s.status).toBe("partial");
    const released = await db.creditLedger.aggregate({ where: { runId: stuck.id, reason: "release" }, _sum: { delta: true } });
    expect(released._sum.delta).toBeGreaterThan(0);
    expect((await db.adRun.findUniqueOrThrow({ where: { id: live.id } })).status).toBe("generating");

    // Idempotent: a second pass touches nothing.
    expect(await reapOrphans(db, { now, maxRunAgeHours: 0.25, stuckRunHours: 0.1, onlyWorkspaceIds: [wsId] })).toEqual({ canceledJobs: 0, finalizedRuns: 0 });
    await db.adJob.update({ where: { id: jFresh.id }, data: { status: "canceled" } });

    // Past maxRunAgeHours the waiting run is reaped even with pending work (hard cap).
    const later = new Date(now.getTime() + 0.1 * 3600_000);
    const capped = await reapOrphans(db, { now: later, maxRunAgeHours: 0.25, stuckRunHours: 0.1, onlyWorkspaceIds: [wsId] });
    expect(capped.finalizedRuns).toBe(1);
    expect(await status(jWaiting.id)).toBe("canceled");
    expect((await db.adRun.findUniqueOrThrow({ where: { id: waiting.id } })).status).toBe("failed");
  });

  it("fails an extracting run whose latest extract job died (restart recovery), not one with a live re-extract", async () => {
    const base = { workspaceId: wsId, userId, url: "https://example.org/", status: "extracting" as const };
    const dead = await db.adRun.create({ data: base });
    const retried = await db.adRun.create({ data: base });
    const t = (m: number) => new Date(now.getTime() - m * 60_000);
    // Real "extract" type on runs of this test workspace only; status dead/queued-in-future so no worker claims them.
    await db.adJob.create({ data: { type: "extract", runId: dead.id, workspaceId: wsId, status: "dead", lastError: "stale lock recovered", createdAt: t(10) } });
    await db.adJob.create({ data: { type: "extract", runId: retried.id, workspaceId: wsId, status: "dead", createdAt: t(10) } });
    const live = await db.adJob.create({ data: { type: "extract", runId: retried.id, workspaceId: wsId, status: "queued", runAt: new Date(now.getTime() + 86_400_000), createdAt: t(1) } });

    const res = await reapOrphans(db, { now, maxRunAgeHours: 24, stuckRunHours: 1, onlyWorkspaceIds: [wsId] });
    expect(res.finalizedRuns).toBe(1);
    const d = await db.adRun.findUniqueOrThrow({ where: { id: dead.id } });
    expect(d.status).toBe("failed");
    expect(d.error).toMatch(/^reaped:/);
    expect((await db.adRun.findUniqueOrThrow({ where: { id: retried.id } })).status).toBe("extracting");
    await db.adJob.update({ where: { id: live.id }, data: { status: "canceled" } });
    await db.adRun.update({ where: { id: retried.id }, data: { status: "canceled" } });
  });

  it("re-reads the site once when many extracts died together (worker outage), then fails", async () => {
    const base = { workspaceId: wsId, userId, url: "https://example.org/", status: "extracting" as const };
    const died = new Date(now.getTime() - 10 * 60_000);
    const runs = [];
    for (let i = 0; i < 3; i++) {
      const r = await db.adRun.create({ data: base });
      runs.push(r);
      await db.adJob.create({ data: { type: "extract", runId: r.id, workspaceId: wsId, status: "dead", lastError: "stale lock recovered", finishedAt: died, priority: 7, payload: { url: base.url, restarts: 3 }, createdAt: died } });
    }
    const res = await reapOrphans(db, { now, maxRunAgeHours: 24, stuckRunHours: 1, onlyWorkspaceIds: [wsId] });
    expect(res.finalizedRuns).toBe(0);
    for (const r of runs) {
      expect((await db.adRun.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("extracting");
      const retry = await db.adJob.findFirstOrThrow({ where: { runId: r.id, type: "extract", status: "queued" } });
      expect(retry.payload).toEqual({ url: base.url, outageRetry: true });
      expect(retry.priority).toBe(7);
      // Keep dev workers off it; then the retry dies of restarts too: no third try, the run fails.
      await db.adJob.update({ where: { id: retry.id }, data: { status: "dead", lastError: "stale lock recovered", finishedAt: died } });
    }
    const again = await reapOrphans(db, { now, maxRunAgeHours: 24, stuckRunHours: 1, onlyWorkspaceIds: [wsId] });
    expect(again.finalizedRuns).toBe(3);
    for (const r of runs) expect((await db.adRun.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("failed");
  });
});

describe("restartKilled", async () => {
  const { restartKilled } = await import("../src/queue/reaper");
  it("only restart-recovery deaths that were not already retried", () => {
    expect(restartKilled({ status: "dead", lastError: "stale lock recovered", payload: {} })).toBe(true);
    expect(restartKilled({ status: "dead", lastError: "worker gone (restart): retried", payload: null })).toBe(true);
    expect(restartKilled({ status: "dead", lastError: "stale lock recovered", payload: { outageRetry: true } })).toBe(false);
    expect(restartKilled({ status: "dead", lastError: "We couldn't open this website.", payload: {} })).toBe(false);
    expect(restartKilled({ status: "queued", lastError: "stale lock recovered", payload: {} })).toBe(false);
  });
});
