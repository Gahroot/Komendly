import { describe, expect, it } from "vitest";
import { keptAdWhere, livePlanWhere, paidOrPlanWorkspaceIds, paidWorkspaceIds } from "./paid";
import { expiredUnpaidWhere } from "./cleanup";

describe("paid workspaces include live plans granted by hand", () => {
  it("unions ledger-paid and live-plan workspaces", async () => {
    const db = {
      creditLedger: { findMany: async () => [{ workspaceId: "ledger" }, { workspaceId: "both" }] },
      adsWorkspace: { findMany: async (args: { where: { parentWorkspaceId?: { in: string[] } } }) => {
        if (args.where.parentWorkspaceId) return args.where.parentWorkspaceId.in.includes("plan") ? [{ id: "client-of-plan" }] : [];
        expect(args.where).toEqual(livePlanWhere(new Date(0)));
        return [{ id: "plan" }, { id: "both" }];
      } },
    };
    expect((await paidOrPlanWorkspaceIds(db as never, new Date(0))).sort()).toEqual(["both", "client-of-plan", "ledger", "plan"]);
  });
  it("paidWorkspaceIds (ops agent) keeps the ledger rule", async () => {
    const db = { creditLedger: { findMany: async () => [{ workspaceId: "ledger" }] } };
    expect(await paidWorkspaceIds(db as never)).toEqual(["ledger"]);
  });
  it("live plan filter never matches a trial workspace and honours unlimited weeks", () => {
    const now = new Date("2026-12-01T00:00:00Z");
    expect(livePlanWhere(now)).toEqual({
      suspendedAt: null,
      OR: [{ adsPlan: { notIn: ["trial", "none"] }, subscriptionStatus: { in: ["active", "trialing", "past_due"] } }, { unlimitedUntil: { gt: now } }],
    });
  });
});

describe("cleanup keeps paid work", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  it("ledger-paid: all ads; plan-only: all but free gift/nurture runs", () => {
    expect(keptAdWhere(["L"], ["P"])).toEqual({ OR: [{ workspaceId: { in: ["L"] } }, { workspaceId: { in: ["P"] }, run: { kind: { notIn: ["gift", "nurture"] } } }] });
    expect(keptAdWhere([], [])).toBeNull();
  });
  it("expired sweep excludes kept ads", () => {
    expect(expiredUnpaidWhere(now, [], [])).toEqual({ expiresAt: { lt: now } });
    expect(expiredUnpaidWhere(now, ["L"], ["P"])).toEqual({ expiresAt: { lt: now }, NOT: { ad: keptAdWhere(["L"], ["P"]) } });
  });
});
