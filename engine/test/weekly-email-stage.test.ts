// The Monday weekly-drop email: first drop = download then post; last week's ads not downloaded = "download one and post it"
// (no swap talk); the swap only after a download. Fake db + fake sender: nothing is ever sent.
import { describe, expect, it } from "vitest";
import { weeklyEmailTick } from "../src/jobs/weekly";
import type { Db } from "../src/db";

const NOW = new Date("2026-12-07T15:00:00Z");
const DAY = 86_400_000;
type Run = { id: string; userId: string; workspaceId: string; brandProfileId: string | null; createdAt: Date; completedAt: Date; kind: string; status: string; user: { email: string; name: string } };
const run = (id: string, daysAgo: number): Run => ({ id, userId: "u1", workspaceId: "w1", brandProfileId: null, createdAt: new Date(NOW.getTime() - daysAgo * DAY), completedAt: new Date(NOW.getTime() - daysAgo * DAY + 600_000), kind: "weekly", status: "completed", user: { email: "sam@example.org", name: "Sam Smith" } });

function fakeDb(runs: Run[], downloadedRunIds: string[]) {
  const sentRows: { id: string }[] = [];
  const db = {
    adsFeatureFlag: { findUnique: async ({ where }: { where: { key: string } }) => (where.key === "lifecycle_email" ? { enabled: true } : null) },
    adRun: {
      // The tick asks for runs finished in the last 7 days (only the newest here); the "previous drop" lookup asks for older ones.
      findMany: async () => runs.filter((r) => NOW.getTime() - r.completedAt.getTime() < 7 * DAY),
      findFirst: async ({ where }: { where: { createdAt: { lt: Date }; id: { not: string } } }) => runs.filter((r) => r.createdAt < where.createdAt.lt && r.id !== where.id.not).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null,
      findUnique: async () => ({ brandProfile: { name: "Smith Plumbing" } }),
    },
    ad: { count: async () => 6, findMany: async () => [] },
    adsEvent: {
      findFirst: async () => null,
      count: async ({ where }: { where: { name: string; runId: string } }) => (where.name === "export_downloaded" && downloadedRunIds.includes(where.runId) ? 1 : 0),
      create: async () => { const row = { id: `e${sentRows.length}` }; sentRows.push(row); return row; },
      delete: async () => ({}),
    },
    studioRender: { count: async () => 0 },
    studioSession: { count: async () => 0 },
  };
  return db as unknown as Db;
}

async function email(runs: Run[], downloaded: string[]) {
  const mails: { subject: string; text: string }[] = [];
  const out = await weeklyEmailTick({ db: fakeDb(runs, downloaded), send: async (m) => { mails.push({ subject: m.subject, text: m.text }); }, env: { LIFECYCLE_EMAIL_SECRET: "s".repeat(32), LIFECYCLE_APP_URL: "https://app.test" } as NodeJS.ProcessEnv, now: () => NOW });
  expect(out.map((o) => o.status)).toEqual(["sent"]);
  return mails[0]!;
}

describe("Monday weekly-drop email", () => {
  it("first drop: 'Your first ads are ready', download then post, button opens the guide, no swap", async () => {
    const m = await email([run("r1", 0)], []);
    expect(m.subject).toBe("Your first ads are ready");
    expect(m.text).toMatch(/download the ones you like, then post them/i);
    expect(m.text).toContain("/ads/runs/r1?utm_source=email&utm_medium=lifecycle&utm_campaign=weekly_drop#launch-guide");
    expect(m.text).not.toMatch(/swap|turn off|5-minute/i);
  });
  it("last week's ads were never downloaded: 'Download one and post it' + guide, no swap", async () => {
    const m = await email([run("r0", 8), run("r1", 0)], []);
    expect(m.text).toMatch(/haven't been downloaded yet. Download one and post it/);
    expect(m.text).toContain("#launch-guide");
    expect(m.text).not.toMatch(/swap|turn off|5-minute/i);
  });
  it("a download of an older pack (not last week's drop) does not unlock the swap", async () => {
    const m = await email([run("r0", 8), run("r1", 0)], ["some-other-run"]);
    expect(m.text).not.toMatch(/swap/i);
  });
  it("last week's ads were downloaded: the Monday swap, button opens the pack", async () => {
    const m = await email([run("r0", 8), run("r1", 0)], ["r0"]);
    expect(m.text).toContain("Your Monday swap: upload last week's Ads Manager results");
    expect(m.text).not.toMatch(/5-minute/);
    expect(m.text).not.toContain("#launch-guide");
    expect(m.text).toContain("/ads/runs/r1?utm_source=email");
  });
});
