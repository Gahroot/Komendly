import { describe, expect, it, vi } from "vitest";
import { expiredUnpaidWhere, paidWorkspaceIds } from "../src/jobs/cleanup";

describe("cleanup keeps paying customers' ads", () => {
  it("excludes paid workspaces from the expiry sweep", () => {
    const now = new Date("2026-11-28T00:00:00Z");
    expect(expiredUnpaidWhere(now, ["ws_paid"])).toEqual({ expiresAt: { lt: now }, ad: { workspaceId: { notIn: ["ws_paid"] } } });
    expect(expiredUnpaidWhere(now, [])).toEqual({ expiresAt: { lt: now } });
  });
  it("paid = any top-up or plan grant", async () => {
    const findMany = vi.fn().mockResolvedValue([{ workspaceId: "a" }, { workspaceId: "b" }]);
    expect(await paidWorkspaceIds({ creditLedger: { findMany } } as never)).toEqual(["a", "b"]);
    expect(findMany.mock.calls[0]![0].where).toEqual({ reason: { in: ["topup", "subscription_grant"] } });
  });
});
