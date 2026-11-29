// Runs against the dev DB from ../.env.local (skipped when DATABASE_URL is absent). Own workspace only.
// A confirmed free pack that fails with 0 ready ads gives the free pack back (RF-006).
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

describe.skipIf(!hasDb)("free pack restore after a failed trial (dev DB)", async () => {
  const { PrismaClient } = await import("@prisma/client");
  const { failRun, maybeFinalizeRun, restoreTrialAfterFailure } = await import("../src/jobs/finalize");
  const db = new PrismaClient();
  const tag = `trial-restore-${process.pid}-${Date.now()}`;
  let wsId = "";
  let userId = "";

  beforeAll(async () => {
    const user = await db.user.create({ data: { email: `${tag}@test.invalid`, passwordHash: "x" } });
    userId = user.id;
    wsId = (await db.adsWorkspace.create({ data: { name: tag, ownerId: user.id } })).id;
  });
  afterAll(async () => {
    await db.ad.deleteMany({ where: { workspaceId: wsId } });
    await db.adJob.deleteMany({ where: { workspaceId: wsId } });
    await db.adRun.deleteMany({ where: { workspaceId: wsId } });
    await db.adsTrialClaim.deleteMany({ where: { workspaceId: wsId } });
    await db.creditLedger.deleteMany({ where: { workspaceId: wsId } });
    await db.adsEvent.deleteMany({ where: { workspaceId: wsId } });
    await db.adsWorkspace.deleteMany({ where: { id: wsId } });
    await db.user.deleteMany({ where: { id: userId } });
    await db.$disconnect();
  });

  const claimTrial = async () => {
    await db.adsTrialClaim.create({ data: { workspaceId: wsId, domainHash: `${tag}:d`, emailHash: `${tag}:e` } });
    await db.adsWorkspace.update({ where: { id: wsId }, data: { trialUsedAt: new Date() } });
  };
  const state = async () => ({
    trialUsedAt: (await db.adsWorkspace.findUniqueOrThrow({ where: { id: wsId } })).trialUsedAt,
    claims: await db.adsTrialClaim.count({ where: { workspaceId: wsId } }),
  });
  const trialRun = (status: "queued" | "generating" | "partial", confirmed = true) =>
    db.adRun.create({ data: { workspaceId: wsId, userId, url: "https://example.org/", status, isTrial: true, confirmedAt: confirmed ? new Date() : null, staticCount: 1, motionCount: 0, ratios: ["4:5"] } });

  it("gives the pack back when every ad failed QC, once", async () => {
    await claimTrial();
    const run = await trialRun("generating");
    await db.ad.create({ data: { runId: run.id, workspaceId: wsId, index: 0, status: "failed_qc", kind: "static", awareness: "most_aware", angle: "a", hook: "h", headline: "x" } });
    const fill = process.env.ADS_TRIAL_SETTLE_FILL;
    process.env.ADS_TRIAL_SETTLE_FILL = "0"; // no typographic replacement: the pack settles failed now
    try {
      expect(await maybeFinalizeRun(db, run.id)).toBe("failed");
    } finally {
      if (fill === undefined) delete process.env.ADS_TRIAL_SETTLE_FILL;
      else process.env.ADS_TRIAL_SETTLE_FILL = fill;
    }
    expect(await state()).toEqual({ trialUsedAt: null, claims: 0 });
    expect(await db.adsEvent.count({ where: { runId: run.id, name: "trial_restored" } })).toBe(1);
    // Idempotent: nothing left to give back, no second event.
    expect(await restoreTrialAfterFailure(db, { ...run, kind: run.kind }, new Date())).toBe(false);
    expect(await db.adsEvent.count({ where: { runId: run.id, name: "trial_restored" } })).toBe(1);
  });

  it("gives the pack back when a confirmed run fails at plan (failRun)", async () => {
    await claimTrial();
    const run = await trialRun("queued");
    await failRun(db, run.id, "plan: gateway down");
    expect(await state()).toEqual({ trialUsedAt: null, claims: 0 });
  });

  it("keeps the pack used after the restore limit or when another trial delivered ads", async () => {
    await claimTrial();
    const third = await trialRun("queued");
    await failRun(db, third.id, "plan: gateway down"); // 3rd failed free pack: over TRIAL_RESTORE_MAX
    expect((await state()).claims).toBe(1);
    expect((await state()).trialUsedAt).not.toBeNull();

    await db.adRun.deleteMany({ where: { workspaceId: wsId } });
    await trialRun("partial");
    const failed = await trialRun("queued");
    await failRun(db, failed.id, "plan: gateway down");
    expect((await state()).claims).toBe(1);
  });

  it("ignores runs that were never confirmed", async () => {
    await db.adRun.deleteMany({ where: { workspaceId: wsId } });
    const run = await trialRun("queued", false);
    expect(await restoreTrialAfterFailure(db, { ...run, kind: run.kind }, new Date())).toBe(false);
    expect((await state()).claims).toBe(1);
  });
});
