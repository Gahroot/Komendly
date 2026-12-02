// The Monday video's message is rebuilt from current data each time it runs (never the stored text). Dev DB.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

describe.skipIf(!process.env.DATABASE_URL)("autopilot fresh prompt (dev DB)", async () => {
  const { PrismaClient } = await import("@prisma/client");
  const { buildAutopilotMessage } = await import("../src/jobs/autopilot-video");
  const { freshAutopilotMessage } = await import("../src/jobs/autopilot-retry");
  const db = new PrismaClient();
  const tag = `fresh-${process.pid}-${Date.now()}`;
  let wsId = "";
  let userId = "";
  beforeAll(async () => {
    const user = await db.user.create({ data: { email: `${tag}@test.invalid`, passwordHash: "x" } });
    userId = user.id;
    wsId = (await db.adsWorkspace.create({ data: { name: tag, ownerId: user.id, creditBalance: 0 } })).id;
  });
  afterAll(async () => {
    await db.brandProfile.deleteMany({ where: { workspaceId: wsId } });
    await db.adsWorkspace.deleteMany({ where: { id: wsId } });
    await db.user.deleteMany({ where: { id: userId } });
    await db.$disconnect();
  });

  it("no brand yet: nothing to build", async () => {
    expect(await buildAutopilotMessage(db, wsId, { focus: null, tz: null, now: new Date("2026-11-30T10:00:00Z") })).toBeNull();
  });

  it("the text follows the date it is built on, not a stored copy", async () => {
    await db.brandProfile.create({ data: { workspaceId: wsId, domain: "bakery.test", url: "https://bakery.test", name: "Test Bakery" } });
    const monday = await freshAutopilotMessage(db, wsId, new Date("2026-11-30T15:00:00Z"));
    const later = await freshAutopilotMessage(db, wsId, new Date("2026-12-07T15:00:00Z"));
    expect(monday?.content).toContain("Test Bakery");
    expect(later?.content).toContain("Test Bakery");
    expect(monday?.content).not.toBe(later?.content);
  });
});
