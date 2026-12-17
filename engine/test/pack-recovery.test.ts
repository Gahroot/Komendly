import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { maybeFinalizeRun } from "../src/jobs/finalize";
import { requestReplacement } from "../src/jobs/replace";

// A render/QC job can die after QC committed ready. Runner.onDead preserves the
// status but still calls requestReplacement before checking for pack completion.
describe.skipIf(!process.env.DATABASE_URL)("trial pack recovery after late job failure", () => {
  const db = new PrismaClient();
  const tag = `pack-recovery-${process.pid}-${Date.now()}`;
  let userId: string;
  let workspaceId: string;
  const passed = { pass: true, attempt: 2, checks: [{ name: "vision", pass: true }] };

  beforeAll(async () => {
    vi.stubEnv("ADS_TRIAL_BONUS", "0");
    vi.stubEnv("ADS_TRIAL_EARLY_DONE", "1");
    userId = (await db.user.create({ data: { email: `${tag}@test.invalid`, passwordHash: "x" } })).id;
    workspaceId = (await db.adsWorkspace.create({ data: { ownerId: userId, name: tag } })).id;
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    if (workspaceId) {
      await db.adsEvent.deleteMany({ where: { workspaceId } });
      await db.adsWorkspace.delete({ where: { id: workspaceId } });
    }
    if (userId) await db.user.delete({ where: { id: userId } });
    await db.$disconnect();
  });

  async function pack(status: "ready" | "failed_qc") {
    const run = await db.adRun.create({ data: { workspaceId, userId, url: "https://example.org/", status: "generating", confirmedAt: new Date(), isTrial: true, staticCount: 1, motionCount: 0 } });
    const base = { runId: run.id, workspaceId, awareness: "most_aware" as const, angle: "a", hook: "h", headline: "x" };
    const original = await db.ad.create({ data: { ...base, index: 0, status, qcReport: status === "ready" ? passed : { pass: false } } });
    const hedge = () => db.ad.create({ data: { ...base, index: 1, status: "rendering", visualBrief: { hedgeOf: original.id } } });
    return { run, original, hedge };
  }

  it("keeps a passed original in the pack instead of swapping in its unfinished hedge", async () => {
    const { run, original, hedge } = await pack("ready");
    await hedge();
    for (let i = 0; i < 2; i++) await requestReplacement(db, original.id, "late render death");
    expect((await db.ad.findUniqueOrThrow({ where: { id: original.id } })).qcReport).toEqual(passed);
    expect(await maybeFinalizeRun(db, run.id)).toBe("completed");
    expect(await maybeFinalizeRun(db, run.id)).toBeNull();
    expect(await db.adsEvent.count({ where: { runId: run.id, name: "run_completed" } })).toBe(1);
    expect(await db.adJob.count({ where: { runId: run.id } })).toBe(0);
    expect(await db.creditLedger.count({ where: { runId: run.id } })).toBe(0);
  });

  it("does not hide a ready ad behind a new pending replacement when there is no hedge", async () => {
    const { run, original } = await pack("ready");
    expect(await requestReplacement(db, original.id, "late QC death")).toBe(false);
    expect((await db.ad.findUniqueOrThrow({ where: { id: original.id } })).qcReport).toEqual(passed);
    expect(await db.adJob.count({ where: { runId: run.id } })).toBe(0);
  });

  it("still adopts an existing hedge for a genuinely failed original", async () => {
    const { run, original, hedge } = await pack("failed_qc");
    const replacement = await hedge();
    expect(await requestReplacement(db, original.id, "failed QC")).toBe(true);
    expect((await db.ad.findUniqueOrThrow({ where: { id: original.id } })).qcReport).toMatchObject({ replacedBy: replacement.id });
    expect(await maybeFinalizeRun(db, run.id)).toBeNull();
    expect(await db.adJob.count({ where: { runId: run.id } })).toBe(0);
  });
});
