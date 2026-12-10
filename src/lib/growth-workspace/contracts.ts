// One growth workspace: the shared, typed view of a customer's growth department (business, connections, objective, authority,
// results, spend, history, pending decisions, pause state) that the web app, scheduled work and AI assistants all read.
// Pure TS + zod (no Prisma/Next): the Prisma glue is workspace-server.ts. Model-facing output goes through redact.ts.
import { z } from "zod";

// ---------- evidence ----------
/**
 * How much a number can be trusted. Never present a lower class as a higher one.
 *  verified: a provider payment (Stripe/QuickBooks/Jobber) · owner_entered: the owner typed it in · platform_reported: Meta says so
 *  system_recorded: Komendly received/handled it itself · estimated: projected or derived · test: practice/test traffic · unknown: no data yet
 */
export const EVIDENCE_CLASSES = ["verified", "owner_entered", "platform_reported", "system_recorded", "estimated", "test", "unknown"] as const;
export type EvidenceClass = (typeof EVIDENCE_CLASSES)[number];

export interface Metric {
  key: string;
  label: string;
  value: number | null;
  unit: "count" | "minor" | "minutes";
  /** ISO currency for unit "minor". */
  currency?: string;
  evidence: EvidenceClass;
  note?: string;
}

// ---------- blockers ----------
export const BLOCKER_TYPES = ["permission", "connection", "plan", "approval"] as const;
export type BlockerType = (typeof BLOCKER_TYPES)[number];
/** What an assistant gets when it can't proceed: what kind of problem, a stable code, plain words and where the human fixes it. */
export interface Blocker { blocker_type: BlockerType; code: string; message: string; self_service_url: string }

// ---------- action envelope ----------
export const ACTION_KINDS = [
  "pause_ads", "pause_inquiry_replies", "pause_all",
  "resume", "set_monthly_limit", "authorize_spend", "launch_meta_campaign",
  "set_autopilot_focus", "create_ad_pack", "create_video", "send_inquiry_reply",
] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

export type ActionTarget = "meta_ads" | "inquiry_replies" | "autopilot" | "creative" | "workspace";
export interface ActionApproval { by: "owner"; reason: string; how: "web_authorization" | "web_approval" | "plan_upgrade"; url: string }

/**
 * Any change Ozzy makes (or proposes) is described the same way, whoever asks: the web app, a scheduled job or an assistant.
 * `status`: draft = proposed and valid but not run · blocked = can't run yet (see blockers/requiredApprovals).
 * A preview never runs anything (sideEffects is always false).
 */
export interface ActionEnvelope {
  kind: ActionKind;
  scope: { workspaceId: string; target: ActionTarget; description: string; ids: string[] };
  cost: { currency: string; spendMinor: number | null; period: "once" | "day" | "month" | null; credits: number | null; note: string };
  impact: { summary: string; evidence: EvidenceClass; before?: string; after?: string };
  requiredApprovals: ActionApproval[];
  /** Whether the effect can be undone, and the way: another tool, or an owner step on the web. */
  reversible: boolean;
  undoRef: string | null;
  status: "draft" | "blocked";
  blockers: Blocker[];
  sideEffects: false;
}

export const previewInputSchema = z.object({
  kind: z.enum(ACTION_KINDS),
  /** set_monthly_limit / authorize_spend / launch_meta_campaign: dollars a month (major units). */
  monthly_limit: z.number().positive().max(1_000_000).optional(),
  /** set_autopilot_focus: the one-sentence focus. */
  focus: z.string().trim().max(300).optional(),
  /** Free-text note (why), kept short. */
  note: z.string().trim().max(400).optional(),
});
export type PreviewInput = z.infer<typeof previewInputSchema>;

// ---------- workspace view ----------
export type Entitlement = "team" | "paid" | "none";

export interface ConnectionHealth {
  provider: string;
  label: string;
  state: "connected" | "not_connected" | "needs_attention";
  detail: string;
  /** What this connection lets Ozzy do. */
  gives: string;
}

export interface ObjectiveView {
  /** Derived from the owner's confirmed brief and Autopilot focus (additive: no objective table yet). */
  statement: string | null;
  source: "brief" | "autopilot_focus" | "none";
  businessType: string | null;
  reach: string | null;
  successDefinition: string | null;
  autopilotFocus: string | null;
  derived: true;
}

export interface AuthorityView {
  ads: null | {
    status: string; state: string; stateReason: string | null;
    monthlyLimitMinor: number; currency: string; zipCount: number; authorizedAt: string; termsVersion: string; launchedAt: string | null;
  };
  inquiryReplies: null | { autoSend: boolean; version: number; expiresAt: string | null; maxSendsPerDay: number; zipCount: number };
  /** Fixed rules, stated so an assistant doesn't have to guess. */
  agentCanPause: true;
  agentCanGrant: false;
  note: string;
}

export interface SpendView {
  month: string | null;
  currency: string;
  monthlyLimitMinor: number | null;
  spent: Metric;
  projected: Metric;
  remainingMinor: number | null;
}

export interface PauseView {
  paused: boolean;
  ads: { paused: boolean; state: string | null; reason: string | null } | null;
  inquiryReplies: { paused: boolean };
  /** Only the signed-in owner can resume (web). */
  resumeBy: "owner_on_web";
}

export interface ActivityItem {
  id: string;
  at: string;
  role: string;
  kind: string;
  /** Plain label. For lead/inquiry kinds this is a fixed sentence, never stored text (it may hold a name). */
  label: string;
  outcome: string;
  byOwner: boolean;
}

export type PendingType = "reply_approval" | "authorization_request";
export interface PendingItem {
  id: string;
  type: PendingType;
  state: string;
  at: string;
  summary: string;
  /** Who has to act: always the owner, on the web. */
  needs: "owner";
  self_service_url: string;
  mode?: string;
  reasons?: string[];
  stage?: string | null;
  requested_by?: string | null;
}

export interface UpcomingItem { source: string; label: string }

export interface WorkspaceView {
  workspaceId: string;
  generatedAt: string;
  business: {
    businessName: string;
    siteUrl: string | null;
    brief: {
      confirmed: boolean; services: string[]; offer: string | null; buyer: string | null; serviceArea: string | null; serviceZips: number;
      hours: string | null; responsePromise: string | null; bookingUrl: string | null; capacityPerWeek: number | null; handoffTopics: string[]; facts: number; gaps: string[];
    };
  };
  plan: { entitlement: Entitlement; hasTeam: boolean; paid: boolean };
  connections: ConnectionHealth[];
  objective: ObjectiveView;
  authority: AuthorityView;
  results: { windowDays: number; metrics: Metric[]; pipeline: Record<string, number> };
  spend: SpendView;
  pause: PauseView;
  activity: ActivityItem[];
  pending: PendingItem[];
  upcoming: UpcomingItem[];
  blockers: Blocker[];
}
