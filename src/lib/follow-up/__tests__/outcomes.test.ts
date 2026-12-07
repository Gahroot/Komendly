import { describe, expect, it } from "vitest";
import { reportOrder, type OrderEvidence, type OrderMatch } from "../outcomes";

const order = { workspaceId: "workspace-1", source: "shopify:test-shop", orderId: "order-10" };
const paid: OrderEvidence = { ...order, kind: "paid", sourceEventId: "evt-paid", test: false, currency: "USD", amountMinor: 5000 };
const refund: OrderEvidence = { ...order, kind: "processed_refund", refundId: "refund-1", sourceEventId: "evt-refund", test: false, currency: "USD", amountMinor: 750 };
const match: OrderMatch = { order, actionKey: "action-1", sourceRecordId: "checkout-3", matchEvidenceId: "provider-link" };

describe("follow-up outcome reporting", () => {
  it("does not turn test payments, refunds without payment, or another workspace's orders into verified sales", () => {
    expect(reportOrder(order, [{ ...paid, test: true }, refund, { ...paid, workspaceId: "workspace-2" }], match)).toEqual({ status: "unknown", reason: "no_paid_evidence" });
  });

  it("separates provider verification from explicit workflow matching", () => {
    expect(reportOrder(order, [paid])).toMatchObject({ status: "verified_paid", matchedActionKey: null, matchEvidenceId: null });
    expect(reportOrder(order, [paid], match)).toMatchObject({ status: "verified_paid", matchedActionKey: "action-1", matchEvidenceId: "provider-link" });
    expect(reportOrder(order, [paid], { ...match, order: { ...order, workspaceId: "workspace-2" } })).toMatchObject({ matchedActionKey: null });
  });

  it("accounts for distinct refunds without double-counting replays", () => {
    expect(reportOrder(order, [paid, refund, { ...refund, sourceEventId: "evt-refund-replay" }, { ...refund, refundId: "refund-2", sourceEventId: "evt-refund-2", amountMinor: 250 }])).toMatchObject({
      status: "verified_paid", currency: "USD", paidMinor: 5000, recordedRefundMinor: 1000, netOfRecordedRefundsMinor: 4000,
      evidenceIds: ["evt-paid", "evt-refund", "evt-refund-2", "evt-refund-replay"],
    });
  });

  it("keeps conflicting financial evidence unknown rather than guessing", () => {
    for (const rows of [[paid, { ...paid, amountMinor: 8000 }], [paid, { ...refund, currency: "EUR" }], [paid, refund, { ...refund, amountMinor: 1 }], [paid, { ...refund, amountMinor: 5001 }]]) {
      expect(reportOrder(order, rows)).toEqual({ status: "unknown", reason: "conflicting_evidence" });
    }
  });
});
