import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config";
import { decodeEntities } from "../src/jobs/extract/crawl";
import { workspaceHasPaid } from "../src/jobs/paid";
import { customerState } from "../src/opsagent/state";

describe("engine optimization & client-workspace guards", () => {
  it("loadConfig honors explicit env argument instead of process.env", () => {
    const cfg = loadConfig({ PORT: "4567", ENGINE_CONCURRENCY: "7", ENGINE_MAX_MOTION: "3", ASSET_TTL_DAYS: "14" });
    expect(cfg.port).toBe(4567);
    expect(cfg.concurrency).toBe(7);
    expect(cfg.maxMotion).toBe(3);
    expect(cfg.assetTtlDays).toBe(14);
  });

  it("decodeEntities does not throw RangeError on out-of-range numeric entities", () => {
    expect(decodeEntities("ok &#9999999999; &#65;")).toBe("ok &#9999999999; A");
  });

  it("workspaceHasPaid resolves client workspace to home workspace for ledger lookup", async () => {
    const findFirst = vi.fn(async ({ where }: { where: { workspaceId: string } }) =>
      where.workspaceId === "home-1" ? { id: "l1" } : null,
    );
    const db = {
      adsWorkspace: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
          where.id === "client-1" ? { id: "client-1", parentWorkspaceId: "home-1" } : null,
        ),
      },
      creditLedger: { findFirst },
    };
    expect(await workspaceHasPaid(db as never, "client-1")).toBe(true);
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ workspaceId: "home-1" }) }));
  });

  it("opsagent customerState resolves home workspace plan/balance/ledger when given client workspaceId", async () => {
    const ledgerFindMany = vi.fn(async () => [{ reason: "topup", delta: 100, note: "pack", stripeRef: "pi_1", createdAt: new Date("2026-12-01T00:00:00Z") }]);
    const db = {
      user: { findUnique: vi.fn(async () => ({ id: "u1", email: "a@b.com", name: "Alice" })) },
      adsWorkspace: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
          where.id === "client-1"
            ? { id: "client-1", parentWorkspaceId: "home-1", name: "Client", adsPlan: "trial", subscriptionStatus: "none", creditBalance: 0 }
            : { id: "home-1", parentWorkspaceId: null, name: "Home", adsPlan: "growth", subscriptionStatus: "active", creditBalance: 50, suspendedAt: null, unlimitedUntil: null, studioFreeVideos: 0, metaConnected: false },
        ),
      },
      creditLedger: { findMany: ledgerFindMany },
      adRun: { findMany: vi.fn(async () => []) },
      adsRefund: { findMany: vi.fn(async () => []) },
      metaConnection: { findUnique: vi.fn(async () => null) },
      marketingMandate: { findUnique: vi.fn(async () => null) },
      adsEvent: { findFirst: vi.fn(async () => null), findMany: vi.fn(async () => []) },
      brandProfile: { findFirst: vi.fn(async () => null) },
    };
    const state = await customerState(db as never, { workspaceId: "client-1" });
    expect(state?.plan).toBe("growth");
    expect(state?.creditBalance).toBe(50);
    expect(ledgerFindMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ workspaceId: "home-1" }) }));
  });
});
