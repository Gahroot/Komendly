import { describe, expect, it, vi } from "vitest";
import { cleanupJob } from "../src/jobs/cleanup";
import { releaseJob } from "../src/queue/queue";
import { Runner } from "../src/runner";

vi.mock("../src/jobs/delivery-watch", () => ({
  deliveryWatch: vi.fn(async () => ({ byKind: {}, healedByKind: {} })),
}));
vi.mock("../src/jobs/paid", () => ({
  ledgerPaidWorkspaceIds: vi.fn(async () => []),
  planWorkspaceIds: vi.fn(async () => []),
  keptAdWhere: vi.fn(() => null),
}));
vi.mock("../src/queue/reaper", () => ({
  reapOrphans: vi.fn(async () => ({})),
  reaperOptionsFromEnv: vi.fn(() => ({})),
}));
vi.mock("../src/jobs/lead-retention", () => ({
  purgeLeadsJob: vi.fn(async () => null),
}));

describe("PR9 engine reliability & cost metering", () => {
  it("cleanupJob skips failedKeys across rounds and stops instead of looping 20x", async () => {
    const deleteRunObjectsDetailed = vi.fn(async (keys: string[]) => ({
      deleted: 0,
      failedKeys: keys,
    }));
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([{ id: "a1", storageKey: "runs/r1/bad.png" }])
      .mockResolvedValueOnce([]);
    const db = {
      adsWorkspace: { findMany: vi.fn(async () => []) },
      adAsset: { findMany, deleteMany: vi.fn(async () => ({ count: 0 })), updateMany: vi.fn(async () => ({ count: 0 })) },
      creditLedger: { findMany: vi.fn(async () => []) },
    };
    const res = await cleanupJob({
      db,
      storage: { deleteRunObjectsDetailed, deleteRunObjects: vi.fn() },
      now: () => new Date("2026-12-28T00:00:00Z"),
    } as never);
    expect((res as { deleted: number }).deleted).toBe(0);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(deleteRunObjectsDetailed).toHaveBeenCalledTimes(1);
  });

  it("cleanupJob paginates past failedKeys to delete healthy expired rows behind them", async () => {
    const deleteRunObjectsDetailed = vi.fn(async (keys: string[]) => ({
      deleted: keys.filter((k) => !k.includes("bad")).length,
      failedKeys: keys.filter((k) => k.includes("bad")),
    }));
    const deleteMany = vi.fn(async () => ({ count: 1 }));
    const findMany = vi
      .fn()
      .mockResolvedValueOnce([
        { id: "a1", storageKey: "runs/r1/bad.png" },
        { id: "a2", storageKey: "runs/r2/ok.png" },
      ])
      .mockResolvedValueOnce([]);
    const db = {
      adsWorkspace: { findMany: vi.fn(async () => []) },
      adAsset: { findMany, deleteMany, updateMany: vi.fn(async () => ({ count: 0 })) },
      creditLedger: { findMany: vi.fn(async () => []) },
    };
    const res = await cleanupJob({
      db,
      storage: { deleteRunObjectsDetailed, deleteRunObjects: vi.fn() },
      now: () => new Date("2026-12-28T00:00:00Z"),
    } as never);
    expect((res as { deleted: number }).deleted).toBe(1);
    expect(deleteMany).toHaveBeenCalledWith({ where: { id: { in: ["a2"] } } });
    expect(findMany.mock.calls[1]![0].where.id).toEqual({ notIn: ["a1"] });
  });

  it("releaseJob persists accumulated costMicros", async () => {
    const exec = vi.fn(async () => 1);
    await releaseJob({ $executeRaw: exec } as never, "j1", 0, "transient", 1234.6);
    expect(exec).toHaveBeenCalledTimes(1);
    const args = exec.mock.calls[0] as unknown[];
    expect(args.slice(1)).toContain(1235);
    expect(args.join(" ")).toContain("costMicros");
  });

  it("renderBrowser clears cached promise after launchBrowser failure so the next call retries", async () => {
    const fakeBrowser = { on: vi.fn(), close: vi.fn(async () => undefined) };
    const launchBrowser = vi
      .fn()
      .mockRejectedValueOnce(new Error("Failed to launch the browser"))
      .mockResolvedValueOnce(fakeBrowser);
    const runner = new Runner({
      db: {} as never,
      storage: {} as never,
      provider: {} as never,
      config: { scratchDir: "/tmp", maxConcurrent: 1, workerId: "w1", pollMs: 1000, staleMs: 60_000, assetTtlDays: 35 } as never,
      launchBrowser,
      idleBrowserMs: 0,
    } as never);
    const shared = (runner as unknown as { shared: { renderBrowser: () => Promise<unknown> } }).shared;
    await expect(shared.renderBrowser()).rejects.toThrow("Failed to launch");
    await expect(shared.renderBrowser()).resolves.toBe(fakeBrowser);
    expect(launchBrowser).toHaveBeenCalledTimes(2);
  });
});
