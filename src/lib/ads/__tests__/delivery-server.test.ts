import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ paid: true, plan: false, runKind: "standard", moved: 1, events: [] as Array<{ name: string; props: Record<string, unknown> }>, jobs: [] as Array<Record<string, unknown>>, updates: [] as unknown[] }));
vi.mock("@/lib/prisma", () => {
  const tx = {
    ad: { updateMany: vi.fn(async (a: unknown) => { h.updates.push(a); return { count: h.moved }; }) },
    adJob: { create: vi.fn(async (a: { data: Record<string, unknown> }) => { h.jobs.push(a.data); return { id: "j" }; }) },
  };
  return {
    prisma: {
      creditLedger: { findFirst: vi.fn(async () => (h.paid ? { id: "l" } : null)) },
      adsWorkspace: { findUnique: vi.fn(async () => (h.plan ? { adsPlan: "ad_department", subscriptionStatus: "active", suspendedAt: null, unlimitedUntil: null } : { adsPlan: "trial", subscriptionStatus: "none", suspendedAt: null, unlimitedUntil: null })) },
      adRun: { findUnique: vi.fn(async () => ({ kind: h.runKind })) },
      adsEvent: { create: vi.fn(async (a: { data: { name: string; props: Record<string, unknown> } }) => { h.events.push(a.data); return {}; }) },
      adJob: { findMany: vi.fn(async () => [{ adId: "b" }, { adId: null }]) },
      ad: { findMany: vi.fn(async () => [{ id: "b", kind: "motion", status: "ready", visualBrief: {}, assets: [{ ratio: "9:16" }] }]) },
      $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    },
  };
});

import { queueRestore, restoreForMissingAsset, restoringAdIds } from "../delivery-server";

const ads = [
  { id: "a", kind: "static", status: "ready", visualBrief: {}, assets: [{ ratio: "4:5" }] },
  { id: "b", kind: "motion", status: "ready", visualBrief: {}, assets: [] },
];

beforeEach(() => {
  h.paid = true; h.plan = false; h.runKind = "standard"; h.moved = 1; h.events = []; h.jobs = []; h.updates = [];
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("queueRestore", () => {
  it("paying workspace: moves the file-less ad to planned and enqueues one render job the engine claims", async () => {
    expect(await queueRestore({ workspaceId: "w", runId: "r", ads, source: "run_view" })).toEqual(["b"]);
    expect(h.updates).toEqual([{ where: { id: "b", status: "ready" }, data: { status: "planned", qcAttempts: 0 } }]);
    expect(h.jobs).toEqual([{ type: "render_motion", runId: "r", adId: "b", workspaceId: "w", priority: 120, payload: { reason: "assets_expired_restore", source: "run_view" } }]);
    expect(h.events.map((e) => e.name)).toEqual(["delivery_restore_queued"]);
  });

  it("a plan granted by hand (no top-up/plan-grant ledger row) restores its packs, not its free gift runs", async () => {
    h.paid = false; h.plan = true;
    expect(await queueRestore({ workspaceId: "w", runId: "r", ads, source: "run_view" })).toEqual(["b"]);
    h.runKind = "gift"; h.jobs = [];
    expect(await queueRestore({ workspaceId: "w", runId: "r", ads, source: "run_view" })).toEqual([]);
    expect(h.jobs).toEqual([]);
  });

  it("never queues twice (the engine sweep or another tab got there first)", async () => {
    h.moved = 0;
    expect(await queueRestore({ workspaceId: "w", runId: "r", ads, source: "run_view" })).toEqual([]);
    expect(h.jobs).toEqual([]);
  });

  it("unpaid workspaces: nothing (trial files expire by design)", async () => {
    h.paid = false;
    expect(await queueRestore({ workspaceId: "w", runId: "r", ads, source: "run_view" })).toEqual([]);
    expect(h.updates).toEqual([]);
  });

  it("an error is recorded as delivery_error, never thrown", async () => {
    const { prisma } = await import("@/lib/prisma");
    vi.mocked(prisma.$transaction).mockRejectedValueOnce(new Error("db down"));
    expect(await queueRestore({ workspaceId: "w", runId: "r", ads, source: "zip" })).toEqual([]);
    expect(h.events).toEqual([expect.objectContaining({ name: "delivery_error", props: expect.objectContaining({ where: "queue_restore", message: "Error: db down" }) })]);
  });
});

describe("missing objects", () => {
  it("logs delivery_asset_missing and re-renders the ad whose object 404'd", async () => {
    expect(await restoreForMissingAsset({ assetId: "as1", adId: "b", runId: "r", workspaceId: "w", source: "preview" })).toBe(true);
    expect(h.events.map((e) => e.name)).toEqual(["delivery_asset_missing", "delivery_restore_queued"]);
    expect(h.jobs[0]).toMatchObject({ type: "render_motion", adId: "b" });
  });

  it("restoringAdIds reads open restore jobs", async () => {
    expect([...(await restoringAdIds("r"))]).toEqual(["b"]);
  });
});
