// Ozzy Ops agent: the AdsEvent contract (pure TS + zod; the engine Dockerfile COPYs src/lib/ops/).
// One stream for everything: AdsEvent name='ops_task' rows (kinds below), shared with the separate `ops-coder` service:
//   code_fix  props {kind:'code_fix', key, title, detail, area, severity, createdBy:'ops-agent'}  (contract: do not change)
//   progress  AdsEvent 'ops_task_update' props {key, status:'claimed'|'shipped'|'rolled_back'|'failed'|'needs_human', note, commit?}
//             (written by ops-coder only).
// The agent's own decisions per task are AdsEvent 'ops_agent_run'; every tool call is an AdsEvent 'ops_action' (audit).
import { z } from "zod";

export const OPS_TASK_EVENT = "ops_task";
export const OPS_TASK_UPDATE_EVENT = "ops_task_update";
export const OPS_AGENT_RUN_EVENT = "ops_agent_run";
export const OPS_ACTION_EVENT = "ops_action";
export const OPS_SUMMARY_EVENT = "ops_agent_summary";
/** Refund the agent approved under the guarantee; the web cron (/api/cron/ops-watchdog) executes it with Stripe. */
export const OPS_REFUND_REQUEST_EVENT = "ops_refund_request";
export const OPS_REFUND_RESULT_EVENT = "ops_refund_result";

/** Kill switch (AdsFeatureFlag, missing row = OFF; listed in EMERGENCY_FLAGS). */
export const OPS_AGENT_FLAG = "ops_agent";
/** EngineHeartbeat id: meta {dry, reroute, lastRunAt...}. Web and kly read it to know whether the agent is live. */
export const OPS_AGENT_HEARTBEAT = "ops_agent";
/** The mailbox customer replies go to once re-routed (kly IMAP reads it into AdsEvent email_replied). */
export const AGENT_MAILBOX = "hello@getkomendly.com";
export const NOLAN_EMAIL = "nolan@prestyj.com";
export const OPS_AGENT_MODEL = "gpt-6.2-sol";
/** Header on mail the agent itself sends to Nolan (escalations, daily summary): never intercepted. */
export const OPS_MAIL_HEADER = "X-Komendly-Ops";

export const TASK_KINDS = ["support", "delivery", "incident", "payment", "owner_alert", "code_fix"] as const;
export type TaskKind = (typeof TASK_KINDS)[number];
export const CODE_AREAS = ["web", "engine", "kly", "blog-engine", "unknown"] as const;
export const SEVERITIES = ["p1", "p2", "p3"] as const;

/** Shared contract with ops-coder: exactly these fields. */
export const CodeFixTaskSchema = z.object({
  kind: z.literal("code_fix"),
  key: z.string().min(3).max(200),
  title: z.string().min(3).max(200),
  detail: z.string().min(10).max(6000),
  area: z.enum(CODE_AREAS),
  severity: z.enum(SEVERITIES),
  createdBy: z.literal("ops-agent"),
});
export type CodeFixTask = z.infer<typeof CodeFixTaskSchema>;

export const CODER_STATUSES = ["claimed", "shipped", "rolled_back", "failed", "needs_human"] as const;
export const CoderUpdateSchema = z.object({ key: z.string(), status: z.enum(CODER_STATUSES), note: z.string().default(""), commit: z.string().optional() });
export type CoderUpdate = z.infer<typeof CoderUpdateSchema>;

/** Every non-code_fix task: same name, same key/title/detail/severity, plus references the agent needs. */
export const AgentTaskSchema = z.object({
  kind: z.enum(["support", "delivery", "incident", "payment", "owner_alert"]),
  key: z.string().min(3).max(200),
  title: z.string().max(200),
  detail: z.string().max(6000),
  severity: z.enum(SEVERITIES).default("p3"),
  createdBy: z.literal("ops-agent"),
  /** Customer it is about (when known). */
  email: z.string().nullable().default(null),
  userId: z.string().nullable().default(null),
  workspaceId: z.string().nullable().default(null),
  /** Source rows: email_replied emailId, run/ad/job ids, incident id, alert subject... */
  refs: z.record(z.string(), z.string()).default({}),
});
export type AgentTask = z.infer<typeof AgentTaskSchema>;
export type OpsTask = AgentTask | CodeFixTask;

export function parseTask(props: unknown): OpsTask | null {
  const k = (props as { kind?: unknown } | null)?.kind;
  const r = k === "code_fix" ? CodeFixTaskSchema.safeParse(props) : AgentTaskSchema.safeParse(props);
  return r.success ? r.data : null;
}

/** Outcome of one agent pass over a task (AdsEvent ops_agent_run). */
export const RUN_STATUSES = ["resolved", "waiting_customer", "escalated", "no_action", "failed", "skipped", "handled_earlier"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

export interface ActionRecord {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  /** Dry mode: the action was only decided, not done. */
  dry: boolean;
  /** Policy refused it (reason). */
  blocked: string | null;
  result: string;
}

export interface ReplyVerdict {
  attempt: number;
  lint: string[];
  claims: { claim: string; supportedBy: string[]; verdict: "supported" | "unsupported"; why?: string }[];
  ok: boolean;
}

export interface AgentRunProps {
  key: string;
  kind: string;
  dry: boolean;
  status: RunStatus;
  summary: string;
  steps: number;
  actions: ActionRecord[];
  /** Final customer reply (sent, or drafted in dry mode) and its verifier verdicts. */
  reply: { to: string; subject: string; text: string; sent: boolean; verdicts: ReplyVerdict[] } | null;
  escalation: { category: string; reason: string } | null;
  error: string | null;
  model: string;
}
