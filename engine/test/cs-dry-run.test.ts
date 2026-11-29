import { describe, expect, it, vi } from "vitest";
import { csTick } from "../src/customersuccess/loop";
import type { Db } from "../src/db";

// CS_DRY_RUN=1 must record a dry heartbeat (dry:true + would-send count), never real output, so health reads "dry",
// not "silent" / SYSTEM DOWN.
const now = new Date("2026-11-27T12:00:00Z");
const ago = (h: number) => new Date(now.getTime() - h * 3_600_000);

function fakeDb() {
  const beats = new Map<string, unknown>();
  const created: unknown[] = [];
  const db = {
    adsFeatureFlag: { findUnique: async ({ where }: { where: { key: string } }) => (where.key === "sys_activation_rescue" ? { enabled: true } : null) },
    engineHeartbeat: {
      findUnique: async ({ where }: { where: { id: string } }) => (beats.has(where.id) ? { meta: beats.get(where.id) } : null),
      upsert: async ({ where, create }: { where: { id: string }; create: { meta: unknown } }) => { beats.set(where.id, create.meta); },
    },
    adsWorkspace: { findMany: async () => [{ id: "w1", name: "Acme", ownerId: "u1", adsPlan: "free", subscriptionStatus: "none", canceledAt: null, suspendedAt: null, createdAt: ago(48) }] },
    user: { findMany: async () => [{ id: "u1", email: "sam@acme-plumbing.com", name: "Sam", createdAt: ago(48) }] },
    adsEvent: {
      findMany: async () => [],
      findFirst: async () => null,
      create: async (a: unknown) => { created.push(a); return { id: "e1" }; },
      delete: async () => undefined,
    },
    adRun: { findMany: async () => [{ id: "r1", workspaceId: "w1", status: "failed", isTrial: true, completedAt: ago(3), createdAt: ago(4), error: "render crashed" }] },
    brandProfile: { findMany: async () => [] },
    adsReferralCode: { findMany: async () => [] },
    metaConnection: { findMany: async () => [] },
    ad: { groupBy: async () => [] },
  };
  return { db: db as unknown as Db, beats, created };
}

describe("customer success dry run", () => {
  it("sends nothing, writes no events, records dry:true with the would-act count", async () => {
    const { db, beats, created } = fakeDb();
    const send = vi.fn();
    const r = await csTick({ db, provider: null, send, env: { CS_DRY_RUN: "1", LIFECYCLE_EMAIL_SECRET: "s" }, now: () => now });
    expect(send).not.toHaveBeenCalled();
    expect(created).toEqual([]);
    expect(r.dry).toBe(true);
    // failed pack: 1 activation_stuck record + 1 bug alert to Nolan + 1 rescue email, all only "would".
    expect(r.wouldSend.activation_rescue).toBe(3);
    const meta = beats.get("system:activation_rescue") as { dry: boolean; wouldAct: number; outputs: number; lastOutputAt: string | null };
    expect(meta).toMatchObject({ dry: true, wouldAct: 3, outputs: 0, lastOutputAt: null });
  });
});
