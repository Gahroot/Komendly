import { decideDispatch, reconcileDelivery, type DeliveryObservation, type DispatchSnapshot, type FollowUpAction, type StopReason } from "./policy";

type ReviewReason = "state_unknown" | "snapshot_mismatch" | "clock_invalid" | "delivery_uncertain" | "retry_exhausted";
export type DispatchResult =
  | { status: "not_claimed" }
  | { status: "queued"; dueAt: number }
  | { status: "stopped"; reason: StopReason }
  | { status: "review"; reason: ReviewReason }
  | { status: "accepted" | "delivered"; providerReceiptId: string };

type ClaimedAction = { claimId: string; action: FollowUpAction };

/** Implement with a unique action key and conditional, atomic state transitions in the queue store. */
export interface DispatchQueue {
  claimDue(actionKey: string, now: number): Promise<ClaimedAction | null>;
  // Move the current claim into a non-reclaimable dispatching state before external I/O.
  // Re-check locally authoritative approval, pause, connection and billing state in the same transaction.
  // Expired pre-send claims can go back to the queue; stale dispatching claims go to review, never queued.
  beginAttempt(claim: ClaimedAction, now: number): Promise<{ attempt: number } | null>;
  // Compare-and-set by claimId, conditional on the corresponding pre-send or dispatching state.
  finish(claim: ClaimedAction, result: Exclude<DispatchResult, { status: "not_claimed" }>): Promise<void>;
}

export interface DispatchDependencies {
  queue: DispatchQueue;
  now: () => number;
  getFreshState: (action: FollowUpAction) => Promise<DispatchSnapshot>;
  send: (action: FollowUpAction, idempotencyKey: string) => Promise<DeliveryObservation>;
}

const MAX_ATTEMPTS = 3;

export async function dispatchFollowUp(key: string, deps: DispatchDependencies): Promise<DispatchResult> {
  const { queue, now } = deps;
  const claim = await queue.claimDue(key, now());
  if (!claim) return { status: "not_claimed" };
  const finish = async (result: Exclude<DispatchResult, { status: "not_claimed" }>) => {
    await queue.finish(claim, result);
    return result;
  };

  let state: DispatchSnapshot;
  try {
    state = await deps.getFreshState(claim.action);
  } catch {
    return finish({ status: "review", reason: "state_unknown" });
  }
  const decision = decideDispatch(claim.action, state, now());
  switch (decision.status) {
    case "wait": return finish({ status: "queued", dueAt: decision.dueAt });
    case "stop": return finish({ status: "stopped", reason: decision.reason });
    case "review": return finish(decision);
  }

  const sending = await queue.beginAttempt(claim, now());
  if (!sending) return { status: "not_claimed" };
  if (sending.attempt > MAX_ATTEMPTS) return finish({ status: "review", reason: "retry_exhausted" });
  let observation: DeliveryObservation;
  try {
    observation = await deps.send(claim.action, decision.idempotencyKey);
  } catch {
    observation = { status: "uncertain" };
  }
  const result = reconcileDelivery(observation, now());
  if (result.status === "retry") {
    return sending.attempt === MAX_ATTEMPTS
      ? finish({ status: "review", reason: "retry_exhausted" })
      : finish({ status: "queued", dueAt: result.dueAt });
  }
  return finish(result);
}
