import { describe, expect, it } from "vitest";
import { fullyRefundedWorkspaces } from "../refunded-payers";
import { decideFirst10 } from "../first10";
import { isInternalEmail } from "../../internal-email";

describe("refunded payers", () => {
  it("a full refund removes the customer, even when the charge was logged twice", () => {
    const out = fullyRefundedWorkspaces(new Map([["robb", 9700]]), [{ workspaceId: "robb", amountCents: 9700 }, { workspaceId: "robb", amountCents: 9700 }]);
    expect([...out]).toEqual(["robb"]);
  });
  it("a small goodwill refund on a kept purchase does not", () => {
    expect(fullyRefundedWorkspaces(new Map([["a", 9700]]), [{ workspaceId: "a", amountCents: 900 }]).size).toBe(0);
  });
  it("unknown first amount: any refund counts; no refund never counts", () => {
    expect(fullyRefundedWorkspaces(new Map([["a", 0], ["b", 900]]), [{ workspaceId: "a", amountCents: 100 }]).has("a")).toBe(true);
    expect(fullyRefundedWorkspaces(new Map([["b", 900]]), []).size).toBe(0);
  });
  it("first-10 does not count a refunded payer", () => {
    const pay = (id: string, ws: string) => ({ id, name: "purchased", workspaceId: ws, createdAt: "2026-11-30T17:56:00Z", props: { amountCents: 900, checkoutSessionId: "cs_live_" + id } });
    const r = decideFirst10({ payments: [pay("1", "w1"), pay("2", "w2")], owners: { w1: { email: "a@gmail.com" }, w2: { email: "b@gmail.com" } }, refundedWorkspaces: new Set(["w1"]), ownerExcluded: { workspaceIds: new Set(), emails: new Set() } });
    expect(r.verified).toBe(1);
    expect(r.excluded.map((e) => e.reason)).toEqual(["refunded"]);
  });
  it("Shopify's reviewer logins are internal", () => {
    expect(isInternalEmail("apprevtest1@shopify.com", {})).toBe(true);
    expect(isInternalEmail("someone@shopify.com", {})).toBe(false);
  });
});
