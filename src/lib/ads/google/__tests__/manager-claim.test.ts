import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/ads/workspace", () => ({ AdsHttpError: class extends Error { constructor(readonly status: number, readonly code: string, m: string) { super(m); } } }));
import { refuseOtherWorkspaceAccount, refuseUnprovenActiveLink } from "../manager-claim";
import { plainServerError } from "../client-api";

type Conn = { workspaceId: string; customerId: string; mode: string };
const db = (conns: Conn[], published: { workspaceId: string; customerId: string }[] = []) => ({
  googleAdsConnection: { findFirst: async ({ where: w }: { where: { customerId: string; mode: string; workspaceId: { not: string } } }) => conns.find((c) => c.customerId === w.customerId && c.mode === w.mode && c.workspaceId !== w.workspaceId.not) ?? null },
  googlePublish: { findFirst: async ({ where: w }: { where: { workspaceId: string; customerId: string } }) => published.find((p) => p.workspaceId === w.workspaceId && p.customerId === w.customerId) ?? null },
}) as never;
const A = "8000621107";

describe("linking a Google Ads account by its number", () => {
  it("refuses a number another workspace already uses, with a sentence the owner can act on", async () => {
    const e = await refuseOtherWorkspaceAccount(db([{ workspaceId: "owner", customerId: A, mode: "manager" }]), "stranger", A).catch((x) => x);
    expect(e).toMatchObject({ status: 409, code: "account_taken" });
    expect(plainServerError(e.message, "fallback")).toMatch(/sign in with Google instead/);
  });
  it("lets the workspace that holds it link again", async () => {
    await expect(refuseOtherWorkspaceAccount(db([{ workspaceId: "owner", customerId: A, mode: "manager" }]), "owner", A)).resolves.toBeUndefined();
  });
  it("refuses an active link nobody here asked for (the account disconnected, the link stayed)", async () => {
    await expect(refuseUnprovenActiveLink(db([]), "stranger", A, null)).rejects.toMatchObject({ code: "account_taken" });
    await expect(refuseUnprovenActiveLink(db([]), "stranger", A, { mode: "manager", customerId: "1112223333" })).rejects.toMatchObject({ code: "account_taken" });
    await expect(refuseUnprovenActiveLink(db([]), "stranger", A, { mode: "oauth", customerId: A })).rejects.toMatchObject({ code: "account_taken" });
  });
  it("accepts an active link this workspace asked for, or already made campaigns in", async () => {
    await expect(refuseUnprovenActiveLink(db([]), "owner", A, { mode: "manager", customerId: A })).resolves.toBeUndefined();
    await expect(refuseUnprovenActiveLink(db([], [{ workspaceId: "owner", customerId: A }]), "owner", A, null)).resolves.toBeUndefined();
  });
});
