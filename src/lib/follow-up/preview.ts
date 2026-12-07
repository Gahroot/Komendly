import { z } from "zod";
import { measureActivation } from "./activation";
import { PILOT_FIXTURE_ID } from "../shopify/fixture-payment";
import { decideDispatch, planAction, type DispatchSnapshot } from "./policy";

const offerUrl = z.string().trim().max(1024).transform((raw, context) => {
  try {
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^https?:\/\//i.test(raw)) throw new Error();
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.username || url.password || !url.hostname.includes(".")) throw new Error();
    url.hash = "";
    return url.href;
  } catch {
    context.addIssue({ code: 'custom', message: 'Enter your existing product page URL.' });
    return z.NEVER;
  }
});

export const scenarios = ["empty", "eligible", "paid", "opt_out", "background", "shopify_payment"] as const;
export const PREVIEW_JOB = "follow_up_preview";
export const PREVIEW_STATE = "follow_up_preview_state";
export const previewStateKey = (workspaceId: string) => `follow-up-preview:${workspaceId}`;
export const previewJobPayload = z.object({ revision: z.number().int().positive(), scenario: z.enum(["background", "shopify_payment"]).optional() }).strict();
export const previewJobKey = (workspaceId: string, revision: number, scenario?: z.infer<typeof previewJobPayload>["scenario"]) =>
  `follow-up-preview-job:${workspaceId}:${revision}${scenario === "shopify_payment" ? `:${scenario}` : ""}`;
const scenarioSchema = z.enum(scenarios);
const rule = z.object({
  url: z.string(), offer: z.string(), message: z.string(), kind: z.enum(["conversion", "repeat_sale"]),
  delayHours: z.number().int(), approvedAt: z.number(), version: z.number(), paused: z.boolean(),
});
const result = z.object({
  version: z.number(), at: z.number(), scenario: scenarioSchema,
  outcome: z.enum(["listening", "would_send", "paid", "opted_out", "payment_unverified"]), dueAt: z.number().nullable(),
  paymentEvidence: z.literal("shopify_test_order_count").optional(),
  elapsedMs: z.number().nullable(),
});
export const previewStateSchema = z.object({ revision: z.number().int().nonnegative(), rule: rule.nullable(), history: z.array(result) });
const revision = z.coerce.number().int().nonnegative();
export const previewCommandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve"), revision, url: offerUrl, offer: z.string().trim().min(1, "Describe what you’re offering.").max(160), message: z.string().trim().min(1, "Enter the message to preview.").max(600), kind: rule.shape.kind, delayHours: z.coerce.number().int().min(1).max(24 * 90) }),
  z.object({ action: z.literal("pause"), revision }),
  z.object({ action: z.literal("resume"), revision }),
  z.object({ action: z.literal("test"), revision, scenario: scenarioSchema }),
]);
export type PreviewState = z.infer<typeof previewStateSchema>;
export type PreviewScenario = z.infer<typeof scenarioSchema>;
export const emptyPreview: PreviewState = { revision: 0, rule: null, history: [] };
export type PreviewCommand = z.infer<typeof previewCommandSchema>;
export type PreviewJob = { scenario: "background" | "shopify_payment"; status: "pending" | "failed" };
export type PreviewTransition = { state: PreviewState; notice?: string; error?: string; job?: PreviewJob };

export function changePreview(state: PreviewState, command: PreviewCommand, context: { workspaceId: string; now: number; signupAt: number; pilotPayment?: "paid_test_count_confirmed" | "unverified" }): PreviewTransition {
  if (command.revision !== state.revision) return { state, error: "This preview changed in another tab. Review the saved settings and try again." };
  const revision = state.revision + 1;
  const { now, workspaceId, signupAt } = context;
  if (command.action === "approve") {
    const { url, offer, message, kind, delayHours } = command;
    return { state: { ...state, revision, rule: { url, offer, message, kind, delayHours, version: revision, approvedAt: now, paused: false } }, notice: "Test rule approved. Run a labeled scenario below." };
  }
  const current = state.rule;
  if (!current) return { state, error: "Approve a test rule first." };
  if (command.action === "pause" || command.action === "resume") {
    return { state: { ...state, revision, rule: { ...current, paused: command.action === "pause" } }, notice: command.action === "pause" ? "Preview paused." : "Preview resumed. Live sending is still off." };
  }
  if (command.action !== "test" || current.paused) return { state, error: "Resume your preview before running a test." };
  const scenario = command.scenario;
  const isPilotPayment = scenario === "shopify_payment";
  const confirmedPilotPayment = isPilotPayment && context.pilotPayment === "paid_test_count_confirmed";
  if (isPilotPayment && current.kind !== "conversion") return { state, error: "The Shopify payment test uses a checkout follow-up rule." };
  if (state.history.some((entry) => entry.version === current.version && entry.scenario === scenario)) {
    return { state, notice: "That scenario already ran for this rule. No duplicate result was added." };
  }

  let outcome: z.infer<typeof result>["outcome"] = "listening";
  let dueAt: number | null = null;
  if (scenario !== "empty") {
    const action = planAction({ workspaceId, offerId: current.url, kind: current.kind, version: `${current.version}`, approvedAt: current.approvedAt, delayMs: current.delayHours * 3_600_000 },
      { workspaceId, offerId: current.url, kind: current.kind, source: isPilotPayment ? "shopify-test-fixture" : "simulation", sourceRecordId: isPilotPayment ? PILOT_FIXTURE_ID : scenario, occurredAt: now }, now);
    if (!action) return { state, error: "Couldn’t prepare the test opportunity." };
    dueAt = action.dueAt;
    const snapshot: DispatchSnapshot = { workspaceId, actionKey: action.key, ruleVersion: action.ruleVersion, workflow: "active", connection: "connected", subscription: "active", consent: scenario === "opt_out" ? "opted_out" : "permitted", record: scenario === "paid" || confirmedPilotPayment ? "paid" : isPilotPayment ? "unknown" : "eligible", existingFlow: "not_sent" };
    // Simulate the execution decision at the scheduled time. Never call a sender.
    const decision = decideDispatch(action, snapshot, dueAt);
    if (decision.status === "send") outcome = "would_send";
    else if (decision.status === "stop" && (decision.reason === "paid" || decision.reason === "opted_out")) outcome = decision.reason;
    else if (isPilotPayment && decision.status === "review") outcome = "payment_unverified";
    else return { state, error: "The test couldn’t produce a result." };
  }
  // An unverified provider check should not count as activation evidence.
  const evidence = outcome === "payment_unverified" ? null : measureActivation({ workspaceId, ruleVersion: `${current.version}`, signupStartedAt: signupAt, activatedAt: current.approvedAt },
    { workspaceId, ruleVersion: `${current.version}`, evidenceId: `${current.version}:${scenario}`, observedAt: now, mode: "test", status: "simulated" }, 0);
  return { state: { ...state, revision, history: [{ at: now, version: current.version, scenario, outcome, dueAt, ...(confirmedPilotPayment ? { paymentEvidence: "shopify_test_order_count" as const } : {}), elapsedMs: evidence?.elapsedMs ?? null }, ...state.history].slice(0, 20) }, notice: "Test recorded. No message was sent." };
}
