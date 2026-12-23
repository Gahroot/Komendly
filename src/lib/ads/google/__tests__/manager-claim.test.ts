import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/ads/workspace", () => ({ AdsHttpError: class extends Error { constructor(readonly status: number, readonly code: string, m: string) { super(m); } } }));
import { refuseOtherWorkspaceAccount, refuseUnprovenActiveLink } from "../manager-claim";
import { plainServerError } from "../client-api";

type Conn = { workspaceId: string; ownerId: string; customerId: string; mode: string; managerLinkStatus?: string };
type Q = { where: { customerId: string; mode?: string; managerLinkStatus?: string; workspaceId?: { not: string }; workspace: { ownerId: string | { not: string } } } };
const fits = (c: Conn, w: Q["where"]) => c.customerId === w.customerId && (!w.mode || c.mode === w.mode) && (!w.managerLinkStatus || c.managerLinkStatus === w.managerLinkStatus)
  && (!w.workspaceId || c.workspaceId !== w.workspaceId.not) && (typeof w.workspace.ownerId === "string" ? c.ownerId === w.workspace.ownerId : c.ownerId !== w.workspace.ownerId.not);
const db = (conns: Conn[], published: { ownerId: string; customerId: string }[] = []) => ({
  googleAdsConnection: { findFirst: async ({ where }: Q) => conns.find((c) => fits(c, where)) ?? null },
  googlePublish: { findFirst: async ({ where }: Q) => published.find((p) => p.customerId === where.customerId && p.ownerId === where.workspace.ownerId) ?? null },
}) as never;
const A = "8000621107";
const owner = { id: "home", ownerId: "nolan" }, client = { id: "client", ownerId: "nolan" }, stranger = { id: "s", ownerId: "someone" };
const held: Conn = { workspaceId: "home", ownerId: "nolan", customerId: A, mode: "manager", managerLinkStatus: "active" };

describe("linking a Google Ads account by its number", () => {
  it("refuses a number another person already uses, with a sentence the owner can act on", async () => {
    const e = await refuseOtherWorkspaceAccount(db([held]), stranger, A).catch((x) => x);
    expect(e).toMatchObject({ status: 409, code: "account_taken" });
    expect(plainServerError(e.message, "fallback")).toMatch(/sign in with Google instead/);
  });
  it("lets the same owner link it again, also for another client", async () => {
    await expect(refuseOtherWorkspaceAccount(db([held]), owner, A)).resolves.toBeUndefined();
    await expect(refuseOtherWorkspaceAccount(db([held]), client, A)).resolves.toBeUndefined();
    await expect(refuseUnprovenActiveLink(db([held]), client, A, null)).resolves.toBeUndefined();
  });
  it("refuses an active link nobody here asked for (the account disconnected, the link stayed)", async () => {
    await expect(refuseUnprovenActiveLink(db([]), stranger, A, null)).rejects.toMatchObject({ code: "account_taken" });
    await expect(refuseUnprovenActiveLink(db([held]), stranger, A, null)).rejects.toMatchObject({ code: "account_taken" });
    await expect(refuseUnprovenActiveLink(db([]), stranger, A, { mode: "manager", customerId: "1112223333" })).rejects.toMatchObject({ code: "account_taken" });
    await expect(refuseUnprovenActiveLink(db([]), stranger, A, { mode: "oauth", customerId: A })).rejects.toMatchObject({ code: "account_taken" });
  });
  it("does not count the same owner's request that Google hasn't confirmed", async () => {
    await expect(refuseUnprovenActiveLink(db([{ ...held, managerLinkStatus: "pending" }]), client, A, null)).rejects.toMatchObject({ code: "account_taken" });
  });
  it("accepts an active link this workspace asked for, or whose owner already made campaigns in it", async () => {
    await expect(refuseUnprovenActiveLink(db([]), owner, A, { mode: "manager", customerId: A })).resolves.toBeUndefined();
    await expect(refuseUnprovenActiveLink(db([], [{ ownerId: "nolan", customerId: A }]), client, A, null)).resolves.toBeUndefined();
  });
});
