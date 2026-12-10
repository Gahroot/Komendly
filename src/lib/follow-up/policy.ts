// Pure workflow policy, shared by setup preview and the eventual background worker.
// No contact details, provider calls, AI calls, or direct delivery belong here.
export type WorkflowKind = "conversion" | "repeat_sale";

export interface ApprovedRule {
  workspaceId: string;
  offerId: string;
  kind: WorkflowKind;
  version: string;
  approvedAt: number;
  delayMs: number;
}

export interface Opportunity {
  workspaceId: string;
  offerId: string;
  kind: WorkflowKind;
  source: string;
  /** Stable opportunity identifier, not the delivery/event identifier. */
  sourceRecordId: string;
  occurredAt: number;
}

export interface FollowUpAction {
  key: string;
  ruleVersion: string;
  opportunity: Opportunity;
  dueAt: number;
}

/** Returns no action for a different offer/workspace, invalid time, or unapproved rule. */
export function planAction(rule: ApprovedRule, opportunity: Opportunity, now: number): FollowUpAction | null {
  if (rule.workspaceId !== opportunity.workspaceId || rule.offerId !== opportunity.offerId || rule.kind !== opportunity.kind) return null;
  if (![rule.workspaceId, rule.offerId, rule.version, opportunity.source, opportunity.sourceRecordId].every((id) => id.trim())) return null;
  if (![now, rule.approvedAt, opportunity.occurredAt, rule.delayMs].every((n) => Number.isSafeInteger(n) && n >= 0)) return null;
  if (rule.approvedAt > now || opportunity.occurredAt > now) return null;
  const dueAt = Math.max(rule.approvedAt, opportunity.occurredAt + rule.delayMs);
  if (!Number.isSafeInteger(dueAt)) return null;
  return {
    key: JSON.stringify([rule.workspaceId, rule.kind, opportunity.source, opportunity.sourceRecordId]),
    ruleVersion: rule.version,
    opportunity: { ...opportunity },
    dueAt,
  };
}

export type StopReason = "paused" | "rule_changed" | "disconnected" | "subscription_ended" | "opted_out" | "paid" | "refunded" | "replied" | "existing_flow_acted" | "ineligible" | "contact_cap";

/** Fresh provider/workspace snapshot for this specific opportunity. Unknown is not permission. */
export interface DispatchSnapshot {
  workspaceId: string;
  actionKey: string;
  ruleVersion: string;
  workflow: "active" | "paused";
  connection: "connected" | "disconnected" | "unknown";
  subscription: "active" | "ended" | "unknown";
  consent: "permitted" | "opted_out" | "unknown";
  record: "eligible" | "ineligible" | "paid" | "refunded" | "replied" | "unknown";
  existingFlow: "not_sent" | "sent" | "unknown";
  /** Quiet hours (buyer-friendly send window, live.ts quietUntil): the instant sending may resume, or null/absent when not quiet. */
  quietUntil?: number | null;
  /** Per-contact frequency cap (live.ts contactCapped): this buyer already got a follow-up recently. Never spam. */
  contactCapped?: boolean;
}

export type DispatchDecision =
  | { status: "wait"; dueAt: number }
  | { status: "stop"; reason: StopReason }
  | { status: "review"; reason: "state_unknown" | "snapshot_mismatch" | "clock_invalid" }
  | { status: "send"; idempotencyKey: string };

/** Call at execution time after a durable claim, not before queuing. */
export function decideDispatch(action: FollowUpAction, state: DispatchSnapshot, now: number): DispatchDecision {
  if (state.workspaceId !== action.opportunity.workspaceId || state.actionKey !== action.key) return { status: "review", reason: "snapshot_mismatch" };
  if (state.workflow === "paused") return { status: "stop", reason: "paused" };
  if (state.ruleVersion !== action.ruleVersion) return { status: "stop", reason: "rule_changed" };
  if (state.connection === "disconnected") return { status: "stop", reason: "disconnected" };
  if (state.subscription === "ended") return { status: "stop", reason: "subscription_ended" };
  if (state.consent === "opted_out") return { status: "stop", reason: "opted_out" };
  if (state.record === "paid" || state.record === "refunded" || state.record === "replied" || state.record === "ineligible") {
    return { status: "stop", reason: state.record };
  }
  if (state.existingFlow === "sent") return { status: "stop", reason: "existing_flow_acted" };
  if (state.contactCapped) return { status: "stop", reason: "contact_cap" };
  if (!Number.isSafeInteger(now) || now < 0) return { status: "review", reason: "clock_invalid" };
  if (now < action.dueAt) return { status: "wait", dueAt: action.dueAt };
  if (state.workflow !== "active" || state.connection !== "connected" || state.subscription !== "active" || state.consent !== "permitted" || state.record !== "eligible" || state.existingFlow !== "not_sent") {
    return { status: "review", reason: "state_unknown" };
  }
  // Everything else says send, but not in the buyer's night: try again when the quiet window ends.
  if (typeof state.quietUntil === "number" && state.quietUntil > now) return { status: "wait", dueAt: state.quietUntil };
  return { status: "send", idempotencyKey: action.key };
}

export type DeliveryObservation =
  | { status: "accepted" | "delivered"; providerReceiptId: string }
  | { status: "definitely_not_sent"; retryAt: number }
  | { status: "uncertain" };

/** Never automatically retry an attempt that might already have reached a buyer. */
export function reconcileDelivery(result: DeliveryObservation, now: number) {
  if ((result.status === "accepted" || result.status === "delivered") && result.providerReceiptId.trim()) {
    return { status: result.status, providerReceiptId: result.providerReceiptId } as const;
  }
  if (result.status === "definitely_not_sent" && Number.isSafeInteger(now) && now >= 0 && Number.isSafeInteger(result.retryAt) && result.retryAt > now) {
    return { status: "retry", dueAt: result.retryAt } as const;
  }
  return { status: "review", reason: "delivery_uncertain" } as const;
}
