import { describe, expect, it, vi } from "vitest";
import { expiredUnpaidWhere, paidWorkspaceIds } from "../src/jobs/cleanup";

describe("cleanup keeps paying customers' ads", () => {
  it("excludes paid workspaces from the expiry sweep", () => {
    const now = new Date("2026-11-28T00:00:00Z");
    expect(expiredUnpaidWhere(now, ["ws_paid"])).toEqual({ expiresAt: { lt: now }, NOT: { ad: { OR: [{ workspaceId: { in: ["ws_paid"] } }] } } });
    expect(expiredUnpaidWhere(now, [])).toEqual({ expiresAt: { lt: now } });
  });
  it("paid = any top-up or plan grant", async () => {
    const findMany = vi.fn().mockResolvedValue([{ workspaceId: "a" }, { workspaceId: "b" }]);
    expect(await paidWorkspaceIds({ creditLedger: { findMany } } as never)).toEqual(["a", "b"]);
    expect(findMany.mock.calls[0]![0].where).toEqual({ reason: { in: ["topup", "subscription_grant"] } });
  });
});

import { restorePaidAssets } from "../src/jobs/cleanup";
describe("restorePaidAssets", () => {
  it("re-queues a paid ready ad with no files, skips a story whose source has no image", async () => {
    const created: unknown[] = [];
    const tx = { ad: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) }, adJob: { create: vi.fn(async (a: { data: unknown }) => (created.push(a.data), { id: "j" })) } };
    const db = {
      ad: { findMany: vi.fn().mockResolvedValue([
        { id: "a1", kind: "static", runId: "r", workspaceId: "w", visualBrief: {}, run: { isTrial: true } },
        { id: "a2", kind: "static", runId: "r", workspaceId: "w", visualBrief: { locked: true, bonusKind: "story", bonusOf: "a1" }, run: { isTrial: true } },
      ]) },
      adAsset: { count: vi.fn().mockResolvedValue(0) },
      $transaction: (f: (t: typeof tx) => unknown) => f(tx),
    };
    expect(await restorePaidAssets({ db } as never, ["w"])).toBe(1);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ type: "render_static", adId: "a1" });
  });
});
