import { describe, expect, it } from "vitest";
import { loadScoreboardCounts } from "../scoreboard-counts";

const now = new Date("2026-12-07T00:00:00Z");
const inside = new Date("2026-12-01"), outside = new Date("2026-10-01");
// tiny fake: honours the where clauses loadScoreboardCounts uses
const fake = (d: { events: any[]; runs: any[]; workspaces: any[]; users: any[]; refunds: any[] }) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
  adsEvent: { findMany: async ({ where }: any) => d.events.filter((e) => e.name === where.name && (!where.createdAt || e.createdAt >= where.createdAt.gte) && (!where.workspaceId || e.workspaceId)) }, // eslint-disable-line @typescript-eslint/no-explicit-any
  adRun: { findMany: async ({ where }: any) => d.runs.filter((r) => r.isTrial && where.status.in.includes(r.status) && r.createdAt >= where.createdAt.gte) }, // eslint-disable-line @typescript-eslint/no-explicit-any
  adsWorkspace: { findMany: async () => d.workspaces },
  user: { findMany: async () => d.users },
  adsRefund: { findMany: async () => d.refunds },
});

describe("loadScoreboardCounts", () => {
  it("excludes internal accounts, counts completed trial runs (not first_ad_ready events) and drops refunded unlocks", async () => {
    const db = fake({
      users: [{ id: "u1", email: "a@shop.com" }, { id: "u2", email: "b@store.com" }, { id: "u3", email: "e2e-test+1@gmail.com" }, { id: "u4", email: "c@brand.com" }],
      workspaces: [{ id: "w1", ownerId: "u1" }, { id: "w2", ownerId: "u2" }, { id: "w3", ownerId: "u3" }, { id: "w4", ownerId: "u4" }],
      events: [
        { name: "signed_up", workspaceId: "w1", userId: "u1", createdAt: inside },
        { name: "signed_up", workspaceId: "w2", userId: "u2", createdAt: inside },
        { name: "signed_up", workspaceId: "w3", userId: "u3", createdAt: inside },
        { name: "signed_up", workspaceId: "w4", userId: "u4", createdAt: outside },
        ...Array.from({ length: 10 }, () => ({ name: "first_ad_ready", workspaceId: "w1", createdAt: inside })),
        { name: "purchased", workspaceId: "w1", props: { amountCents: 900 }, createdAt: inside },
        { name: "purchased", workspaceId: "w2", props: { amountCents: 9700 }, createdAt: inside },
        { name: "purchased", workspaceId: "w3", props: { amountCents: 900 }, createdAt: inside },
      ],
      runs: [
        { id: "r1", workspaceId: "w1", isTrial: true, status: "completed", createdAt: inside },
        { id: "r2", workspaceId: "w2", isTrial: true, status: "partial", createdAt: inside },
        { id: "r3", workspaceId: "w2", isTrial: true, status: "failed", createdAt: inside },
        { id: "r4", workspaceId: "w3", isTrial: true, status: "completed", createdAt: inside },
        { id: "r1b", workspaceId: "w1", isTrial: true, status: "completed", createdAt: inside },
        { id: "r5", workspaceId: "w1", isTrial: false, status: "completed", createdAt: inside },
      ],
      refunds: [{ workspaceId: "w2", amountCents: 9700 }, { workspaceId: "w2", amountCents: 9700 }],
    });
    expect(await loadScoreboardCounts(db, now)).toEqual({ signups30d: 2, first30d: 2, unlocks: 1 });
  });
});
