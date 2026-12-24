import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  adAssetFindUnique: vi.fn(),
  adRunFindUnique: vi.fn(),
  userFindUnique: vi.fn(),
  wsFindUnique: vi.fn(),
  wsUpdate: vi.fn(),
  ledgerFindFirst: vi.fn(),
  ledgerFindUnique: vi.fn(),
  ledgerAggregate: vi.fn(),
  ledgerCreate: vi.fn(),
  queryRaw: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    adAsset: { findUnique: mocks.adAssetFindUnique },
    adRun: { findUnique: mocks.adRunFindUnique, findUniqueOrThrow: mocks.adRunFindUnique },
    user: { findUnique: mocks.userFindUnique },
    adsWorkspace: { findUnique: mocks.wsFindUnique, update: mocks.wsUpdate },
    creditLedger: {
      findFirst: mocks.ledgerFindFirst,
      findUnique: mocks.ledgerFindUnique,
      aggregate: mocks.ledgerAggregate,
      create: mocks.ledgerCreate,
    },
    $queryRaw: mocks.queryRaw,
    $transaction: mocks.transaction,
  },
}));

describe("PR 2 client-workspace & save-link guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.LIFECYCLE_EMAIL_SECRET = "test-secret-key-for-save-link";
    mocks.transaction.mockImplementation(async (fn: (tx: unknown) => unknown) =>
      fn({
        $queryRaw: mocks.queryRaw,
        adsWorkspace: { findUnique: mocks.wsFindUnique, update: mocks.wsUpdate },
        creditLedger: {
          findFirst: mocks.ledgerFindFirst,
          findUnique: mocks.ledgerFindUnique,
          aggregate: mocks.ledgerAggregate,
          create: mocks.ledgerCreate,
        },
      }),
    );
  });

  it("saveLinkAccess rejects a client workspace whose home workspace is suspended", async () => {
    const { saveLinkPath, saveLinkAccess } = await import("../save-link-server");
    const token = saveLinkPath("run-1")!.split("/").pop()!;
    mocks.adRunFindUnique.mockResolvedValue({
      userId: "u1",
      workspace: { id: "client-1", parentWorkspaceId: "home-1", suspendedAt: null, adsPlan: "trial", subscriptionStatus: "none" },
    });
    mocks.userFindUnique.mockResolvedValue({ id: "u1", email: "a@b.com" });
    mocks.wsFindUnique.mockResolvedValue({
      id: "home-1",
      suspendedAt: new Date("2026-12-01T00:00:00Z"),
      adsPlan: "agency",
      subscriptionStatus: "active",
    });
    await expect(saveLinkAccess(token)).rejects.toMatchObject({ status: 404, code: "link_expired" });
  });

  it("grantUnlimitedWeek resolves client workspace to home workspace before locking and updating", async () => {
    const { grantUnlimitedWeek } = await import("../credits");
    mocks.wsFindUnique.mockResolvedValue({ parentWorkspaceId: "home-1" });
    mocks.queryRaw.mockResolvedValue([{ creditBalance: 40, unlimitedUntil: null }]);
    mocks.ledgerFindUnique.mockResolvedValue(null);
    mocks.ledgerCreate.mockResolvedValue({});
    mocks.wsUpdate.mockResolvedValue({});

    const until = await grantUnlimitedWeek("client-1", "cs_test_1", new Date("2026-12-23T00:00:00Z"));
    expect(until).toBeInstanceOf(Date);
    expect(mocks.ledgerCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ workspaceId: "home-1" }) }));
    expect(mocks.wsUpdate).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "home-1" } }));
  });

  it("voidEditorPass checks home workspace ledger when given a client workspace", async () => {
    const { voidEditorPass } = await import("../credits");
    mocks.wsFindUnique.mockResolvedValue({ parentWorkspaceId: "home-1" });
    mocks.ledgerFindFirst.mockResolvedValue(null);
    mocks.queryRaw.mockResolvedValue([{ creditBalance: 10 }]);
    mocks.ledgerFindUnique.mockResolvedValue(null);
    mocks.ledgerCreate.mockResolvedValue({});

    await voidEditorPass("client-1", "re_1", new Date("2026-12-01T00:00:00Z"));
    expect(mocks.ledgerFindFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ workspaceId: "home-1" }) }));
    expect(mocks.ledgerCreate).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ workspaceId: "home-1" }) }));
  });

  it("saveItems stays compatible with lightweight save-pictures ad shape", async () => {
    const { saveItems } = await import("../save-pack");
    const items = saveItems({
      ads: [
        {
          id: "ad1",
          index: 0,
          status: "ready",
          headline: "Hello",
          locked: false,
          pick: false,
          assets: [{ id: "as1", ratio: "4:5", mime: "image/png", width: 1080, height: 1350 }],
        },
      ],
    } as Parameters<typeof saveItems>[0]);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ id: "as1", adId: "ad1", ratio: "4:5" });
  });
});
