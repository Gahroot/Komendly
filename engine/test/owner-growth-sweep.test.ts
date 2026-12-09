// Engine side of the owner growth service: the sweep's wiring (flag, secret, SMTP mapping, AI provider) and its
// no-overlap guard. The pipeline's DB behaviour is covered by src/lib/owner-growth/__tests__/server-flow.test.ts.
import { describe, expect, it } from "vitest";
import { engineGrowthDeps, ownerGrowthSweepTick } from "../src/jobs/owner-growth-sweep";
import type { Db } from "../src/db";

function fakeDb(o: { flag?: boolean; orphans?: Array<{ id: string; workspaceId: string }>; slow?: Promise<void> } = {}) {
  const calls: string[] = [];
  const db = {
    adsFeatureFlag: { findUnique: async ({ where }: { where: { key: string } }) => (calls.push(`flag:${where.key}`), o.flag ? { enabled: true } : null) },
    growthService: { findMany: async () => (await o.slow, calls.push("paused?"), []) },
    growthOpportunity: { findMany: async () => (calls.push("orphans"), []), findUnique: async () => null },
    growthActionAttempt: { findMany: async () => (calls.push("stuck"), []) },
  };
  return { db: db as unknown as Db, calls };
}
const provider = { text: async () => ({ text: "{}", json: { ok: 1 }, usage: { costMicros: 0, latencyMs: 1 } }) };

describe("engineGrowthDeps", () => {
  it("reads sys_inquiry_reply from the DB (missing row = off)", async () => {
    expect(await engineGrowthDeps(fakeDb().db, provider, {}).flagOn()).toBe(false);
    const on = fakeDb({ flag: true });
    expect(await engineGrowthDeps(on.db, provider, {}).flagOn()).toBe(true);
    expect(on.calls).toContain("flag:sys_inquiry_reply");
  });
  it("uses the same opt-out secret order as the web app, and the app URL", () => {
    const d = engineGrowthDeps(fakeDb().db, provider, { LIFECYCLE_EMAIL_SECRET: "life", NEXT_PUBLIC_APP_URL: "https://app.test/" });
    expect(d.secret).toBe("life");
    expect(d.appUrl).toBe("https://app.test");
    expect(engineGrowthDeps(fakeDb().db, provider, { GROWTH_INBOUND_SECRET: "g", LIFECYCLE_EMAIL_SECRET: "life" }).secret).toBe("g");
    expect(engineGrowthDeps(fakeDb().db, provider, {}).secret).toBeNull();
  });
  it("no SMTP configured = definitely not sent (never 'accepted')", async () => {
    const d = engineGrowthDeps(fakeDb().db, provider, {});
    expect(await d.send({ to: "a@b.co", subject: "s", text: "t", html: "h", headers: { "Message-ID": "<m>" } })).toMatchObject({ status: "not_sent" });
  });
  it("drafts with the engine's AI provider", async () => {
    expect(await engineGrowthDeps(fakeDb().db, provider, {}).text({ system: "s", prompt: "p" })).toEqual({ text: "{}", json: { ok: 1 } });
  });
});

describe("ownerGrowthSweepTick", () => {
  it("never overlaps itself", async () => {
    let release!: () => void;
    const slow = new Promise<void>((r) => { release = r; });
    const f = fakeDb({ slow });
    const first = ownerGrowthSweepTick(engineGrowthDeps(f.db, provider, {}));
    expect(await ownerGrowthSweepTick(engineGrowthDeps(f.db, provider, {}))).toBeNull();
    release();
    expect(await first).toEqual({ drafted: 0, dispatched: 0, skippedPaused: 0 });
    expect(f.calls).toEqual(["paused?", "orphans", "stuck"]);
  });
});
