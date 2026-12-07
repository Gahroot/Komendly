// Reporting is based on provider records, not timing proximity or a delivery receipt.
export type OrderRef = { workspaceId: string; source: string; orderId: string };
type Evidence = OrderRef & { sourceEventId: string; test: boolean; currency: string; amountMinor: number };
export type OrderEvidence = Evidence & ({ kind: "paid" } | { kind: "processed_refund"; refundId: string });
export interface OrderMatch {
  order: OrderRef;
  /** A match must link an explicit source record to this action, not just a buyer or timestamp. */
  actionKey: string;
  sourceRecordId: string;
  matchEvidenceId: string;
}

const sameOrder = (left: OrderRef, right: OrderRef) =>
  left.workspaceId === right.workspaceId && left.source === right.source && left.orderId === right.orderId;

function invalid(row: OrderEvidence) {
  return !row.sourceEventId.trim() || !/^[A-Z]{3}$/.test(row.currency) || !Number.isSafeInteger(row.amountMinor) || row.amountMinor < 0 ||
    (row.kind === "processed_refund" && !row.refundId.trim());
}

export function reportOrder(order: OrderRef, evidence: ReadonlyArray<OrderEvidence>, match?: OrderMatch) {
  const relevant = evidence.filter((row) => !row.test && sameOrder(order, row));
  const paid = relevant.find((row) => row.kind === "paid");
  if (!paid) return { status: "unknown", reason: "no_paid_evidence" } as const;
  const byRefund = new Map<string, number>();
  for (const row of relevant) {
    if (invalid(row) || row.currency !== paid.currency || (row.kind === "paid" && row.amountMinor !== paid.amountMinor)) {
      return { status: "unknown", reason: "conflicting_evidence" } as const;
    }
    if (row.kind === "processed_refund") {
      const prior = byRefund.get(row.refundId);
      if (prior !== undefined && prior !== row.amountMinor) return { status: "unknown", reason: "conflicting_evidence" } as const;
      byRefund.set(row.refundId, row.amountMinor);
    }
  }
  const refundedMinor = [...byRefund.values()].reduce((sum, value) => sum + value, 0);
  if (refundedMinor > paid.amountMinor) return { status: "unknown", reason: "conflicting_evidence" } as const;
  const matched = match && sameOrder(order, match.order) && match.actionKey.trim() && match.sourceRecordId.trim() && match.matchEvidenceId.trim() ? match : null;
  return {
    status: "verified_paid",
    currency: paid.currency,
    paidMinor: paid.amountMinor,
    recordedRefundMinor: refundedMinor,
    netOfRecordedRefundsMinor: paid.amountMinor - refundedMinor,
    evidenceIds: [...new Set(relevant.map((row) => row.sourceEventId))].sort(),
    matchedActionKey: matched?.actionKey ?? null,
    matchEvidenceId: matched?.matchEvidenceId ?? null,
  } as const;
}
