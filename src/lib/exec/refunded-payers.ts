// Pure rule: which paying workspaces got their money back. Shared by the scoreboard and the first-10 counter.
// Refunds live in AdsRefund (self-serve button and Stripe-dashboard refunds), not in an AdsEvent named "refunded".
export type RefundRow = { workspaceId: string; amountCents: number };

/**
 * A workspace counts as refunded when what was handed back covers (about) its first payment. A small goodwill
 * refund on top of a kept purchase does not remove the customer. Unknown first amount: any refund counts.
 * `firstPaymentCents` maps workspaceId -> amount of its first payment (0 when unknown).
 */
export function fullyRefundedWorkspaces(firstPaymentCents: ReadonlyMap<string, number>, refunds: readonly RefundRow[]): Set<string> {
  // The same charge can be logged twice (self-serve row + Stripe webhook row); take the largest single refund,
  // and the sum, and compare the smaller of those two readings against the payment so a duplicate never inflates.
  const biggest = new Map<string, number>();
  for (const r of refunds) if (r.amountCents > 0) biggest.set(r.workspaceId, Math.max(biggest.get(r.workspaceId) ?? 0, r.amountCents));
  const out = new Set<string>();
  for (const [ws, refunded] of biggest) {
    const paid = firstPaymentCents.get(ws);
    if (paid === undefined) continue;
    if (paid <= 0 || refunded >= paid * 0.9) out.add(ws);
  }
  return out;
}
