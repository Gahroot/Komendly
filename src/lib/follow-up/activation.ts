// Evidence for the PRD's signup-to-active timer. A setup test is never buyer activity.
export const ACTIVATION_TARGET_MS = 30 * 60 * 1000;

export interface Activation {
  workspaceId: string;
  ruleVersion: string;
  signupStartedAt: number;
  activatedAt: number;
}

type Verification = {
  workspaceId: string;
  ruleVersion: string;
  evidenceId: string;
  observedAt: number;
} & (
  | { mode: "test"; status: "simulated" }
  | { mode: "live"; status: "queued"; scheduledFor: number }
  | { mode: "live"; status: "accepted" }
);

export function measureActivation(activation: Activation, evidence: Verification, activeOwnerMs: number) {
  const { signupStartedAt, activatedAt } = activation;
  if (activation.workspaceId !== evidence.workspaceId || activation.ruleVersion !== evidence.ruleVersion ||
      !evidence.evidenceId.trim()) return null;
  if (![signupStartedAt, activatedAt, evidence.observedAt, activeOwnerMs].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      activatedAt < signupStartedAt || evidence.observedAt < activatedAt) return null;
  if (evidence.status === "queued" && (!Number.isSafeInteger(evidence.scheduledFor) || evidence.scheduledFor < activatedAt)) return null;
  const elapsedMs = evidence.observedAt - signupStartedAt;
  if (activeOwnerMs > elapsedMs) return null;
  return {
    verifiedAt: evidence.observedAt,
    elapsedMs,
    activeOwnerMs,
    withinTarget: elapsedMs <= ACTIVATION_TARGET_MS,
    evidenceId: evidence.evidenceId,
    mode: evidence.mode,
    firstHandledAt: evidence.status === "accepted" ? evidence.observedAt : null,
  };
}
