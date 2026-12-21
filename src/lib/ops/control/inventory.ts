// The catalogue of EVERY autonomous capability. Flag-gated systems come from GROWTH_SYSTEMS (so a new system
// shows up in the ledger automatically); engine loops, Kly steps, Vercel crons and MM hooks are listed here.
// Keep this honest: when you add a loop/cron, add a row (a test fails if a cron in vercel.json is missing).
import { GROWTH_SYSTEMS, systemFlagKey, systemHeartbeatId } from "../../growth/systems";

export type CapabilityKind = "system" | "engine_loop" | "kly_step" | "cron" | "mm_hook";
export interface Capability {
  id: string;
  kind: CapabilityKind;
  label: string;
  purpose: string;
  area: string;
  flag: string | null;
  heartbeat: string | null;
  /** AdsEvent names that prove a run / carry its outputs. */
  markers: string[];
  cycleHours: number;
  idleOk: boolean;
  /** Directly protects/creates revenue: throttled last. */
  revenueCritical: boolean;
  /** Cron route / source file, for the manual. */
  where: string;
  noTelemetry?: boolean;
}

const MARKERS: Record<string, string[]> = {
  revenue_intel: ["revenue_snapshot"], revenue_digest: ["revenue_digest_sent"], optimizer: ["optimizer_cycle"], funnel_monitor: ["funnel_check"],
  reliability: ["reliability_snapshot"], reels: ["reel_ready"], success_agent: ["customer_success_finding"], offer_intel: ["offer_proposal"],
  content_queue: ["content_queue_built"], newsletter: ["newsletter_sent"], delivery_econ: ["finance_snapshot"], ops_control: ["system_status"], ops_digest: ["ops_brief_sent"], exec_coordinator: ["exec_dispatch"], exec_brief: ["digest_sent"], komendly_scorecard: ["komendly_scorecard"], komendly_self_review: ["komendly_self_review"],
};
// Event-driven systems: no output is normal until the trigger happens.
const CRON_OF: Record<string, string> = { komendly_scorecard: "/api/cron/komendly-scorecard", komendly_self_review: "/api/cron/komendly-self-review", revenue_digest: "/api/cron/revenue-digest", indexnow: "/api/cron/indexnow", content_queue: "/api/cron/content-queue", newsletter: "/api/cron/newsletter", funnel_monitor: "/api/cron/funnel-monitor", incidents: "/api/cron/ops-watchdog" };
const IDLE_OK = new Set(["komendly_self_review", "free_audit", "guarantee_watch", "cancel_save", "lead_alerts", "creative_outreach", "creative_publish", "checkout_recovery", "winback", "jobber", "zapier", "shopify", "chrome_ext", "review_video_tool", "agency_ops", "activation_rescue", "reactivation", "expansion", "proof", "data_report", "ops_digest", "exec_brief"]);
const REVENUE_CRITICAL = new Set(["checkout_recovery", "winback", "activation", "proof", "nurture", "cancel_save", "guarantee_watch", "funnel_monitor", "reliability", "review_gifts"]);

export const SYSTEM_CAPABILITIES: Capability[] = GROWTH_SYSTEMS.map((s) => ({
  id: `system:${s.key}`, kind: "system", label: s.label, purpose: s.label, area: s.stage, flag: systemFlagKey(s.key), heartbeat: systemHeartbeatId(s.key),
  markers: MARKERS[s.key] ?? [], cycleHours: Math.max(1, s.cycleMinutes / 60), idleOk: IDLE_OK.has(s.key), revenueCritical: REVENUE_CRITICAL.has(s.key), where: `src/lib/growth/systems.ts (${s.key})${CRON_OF[s.key] ? `; cron ${CRON_OF[s.key]}` : ""}`,
}));

const base = { flag: null, heartbeat: null, markers: [] as string[], idleOk: false, revenueCritical: false };
export const OTHER_CAPABILITIES: Capability[] = [
  { ...base, id: "engine:ai-gateway", kind: "engine_loop", label: "AI gateway loop", purpose: "Runs web AI requests (ai_request) on the Codex subscription, writes ai_result", area: "reliability", flag: "sys_ai_gateway", markers: ["ai_result"], cycleHours: 24, idleOk: true, revenueCritical: true, where: "engine/src/aigateway/loop.ts", noTelemetry: true },
  { ...base, id: "engine:job-runner", kind: "engine_loop", label: "Ad pack / Studio job runner", purpose: "Claims AdJob rows and renders packs, Studio turns", area: "delivery", cycleHours: 1, noTelemetry: true, revenueCritical: true, where: "engine/src/runner.ts", idleOk: true },
  { ...base, id: "engine:lifecycle", kind: "engine_loop", label: "Lifecycle emails", purpose: "Onboarding/unlock/upsell emails", area: "keep", flag: "lifecycle_email", cycleHours: 1, noTelemetry: true, revenueCritical: true, where: "engine/src/lifecycle/send.ts" },
  { ...base, id: "engine:weekly-drop", kind: "engine_loop", label: "Weekly drop", purpose: "Weekly replacement ads for subscribers", area: "keep", cycleHours: 24, idleOk: true, revenueCritical: true, where: "engine/src/jobs/weekly.ts", noTelemetry: true },
  { ...base, id: "engine:bonuses", kind: "engine_loop", label: "Bonus loop", purpose: "Grants and expires customer bonuses", area: "keep", cycleHours: 24, idleOk: true, where: "engine/src/bonuses/loop.ts", noTelemetry: true },
  { ...base, id: "engine:monitor", kind: "engine_loop", label: "Engine/provider monitor", purpose: "Provider login + queue health alerts", area: "reliability", cycleHours: 1, idleOk: true, revenueCritical: true, where: "engine/src/jobs/monitor.ts", noTelemetry: true },
  { ...base, id: "engine:revenue-snapshot", kind: "engine_loop", label: "Revenue snapshot loop", purpose: "Daily revenue_snapshot", area: "intelligence", flag: "sys_revenue_intel", markers: ["revenue_snapshot"], cycleHours: 24, where: "engine/src/revenue/snapshot.ts" },
  { ...base, id: "kly:sender", kind: "kly_step", label: "Kly cold-email sender", purpose: "Sends sequenced cold email within governor caps", area: "acquire", flag: "outbound", noTelemetry: true, cycleHours: 24, revenueCritical: true, where: "kly/src/sender.ts" },
  { ...base, id: "kly:finder", kind: "kly_step", label: "Kly lead finder + verifier", purpose: "Discovers and verifies leads (adlib first)", area: "acquire", flag: "outbound", cycleHours: 24, where: "kly/src/loop.ts", noTelemetry: true },
  { ...base, id: "kly:inbound", kind: "kly_step", label: "Kly IMAP/bounce/unsub processing", purpose: "Replies, bounces, unsubscribes (runs even when sending is off)", area: "acquire", cycleHours: 1, idleOk: true, revenueCritical: true, where: "kly/src/loop.ts", noTelemetry: true },
  { ...base, id: "kly:governor", kind: "kly_step", label: "Kly governor", purpose: "Stops sending on complaints/bounces/no-reply", area: "risk", cycleHours: 1, idleOk: true, where: "kly/src/governor.ts", noTelemetry: true },
  { ...base, id: "engine:ops-agent", kind: "engine_loop", label: "Ozzy Ops agent", purpose: "Support replies, delivery/incident triage, QC refill, escalations, daily summary (dry until OPS_AGENT_DRY=0)", area: "reliability", flag: "ops_agent", heartbeat: "ops_agent", markers: ["ops_agent_run"], cycleHours: 1, idleOk: true, where: "engine/src/opsagent/loop.ts" },
  { ...base, id: "cron:ops-executor", kind: "cron", label: "Ops agent money executor (every 10 min)", purpose: "Executes the agent's refund/goodwill requests after re-checking policy", area: "keep", flag: "ops_agent", cycleHours: 24, idleOk: true, noTelemetry: true, where: "/api/cron/ops-executor" },
  { ...base, id: "cron:subsuccess-boosts", kind: "cron", label: "Subscriber success usage boosts (every 10 min)", purpose: "Grants and expires subscriber usage boosts (expiring bonus credits) after re-checking the caps", area: "keep", flag: "subscriber_success", cycleHours: 24, idleOk: true, noTelemetry: true, where: "/api/cron/subsuccess-boosts" },
  { ...base, id: "cron:owner-growth", kind: "cron", label: "Owner growth hourly (Stripe sync, Meta lead mirror, weekly digest)", purpose: "Verifies owners' paid results from Stripe, mirrors Meta leads into the growth inbox, sends opted-in weekly results emails", area: "keep", flag: "sys_growth_digest", cycleHours: 24, idleOk: true, noTelemetry: true, where: "/api/cron/owner-growth" },
  { ...base, id: "cron:meta-limits", kind: "cron", label: "Meta monthly spend limits (every 5 min)", purpose: "Stops the Meta campaigns Komendly published when an owner's monthly limit is reached; restarts them when there is room again. Never acts when Meta can't be read. Kill switch: AdsFeatureFlag meta_limits_kill", area: "keep", cycleHours: 24, idleOk: true, noTelemetry: true, where: "/api/cron/meta-limits" },
  { ...base, id: "cron:meta-proposals", kind: "cron", label: "Needs-your-OK asks (every 6 hours)", purpose: "Finds ads that spent $20+ in 7 days with no result while the owner's other ads did bring results, and writes an ask the owner sees in the app. Never pauses anything and never emails. Kill switch: AdsFeatureFlag meta_proposals_kill", area: "keep", cycleHours: 24, idleOk: true, noTelemetry: true, where: "/api/cron/meta-proposals" },
  { ...base, id: "cron:giveaway", kind: "cron", label: "Giveaway emails (hourly, :15)", purpose: "After the draw: winner + everyone-else emails, then one reminder 24h before the $97 offer ends. Does nothing outside 2-9 Jan 2027 or while giveaway_emails is off", area: "acquire", flag: "giveaway_emails", markers: ["giveaway_email_sent"], cycleHours: 24, idleOk: true, noTelemetry: true, where: "/api/cron/giveaway" },
  { ...base, id: "cron:scoreboard-digest", kind: "cron", label: "Scoreboard digest (Mon 14:00 UTC)", purpose: "Weekly scoreboard email", area: "intelligence", markers: ["scoreboard_digest_sent"], cycleHours: 168, where: "/api/cron/scoreboard-digest" },
  { ...base, id: "cron:growth-review", kind: "cron", label: "Growth review (Mon 14:30)", purpose: "Weekly ecosystem review", area: "intelligence", flag: "growth_weekly_review", noTelemetry: true, cycleHours: 168, where: "/api/cron/growth-review" },
  { ...base, id: "cron:botd", kind: "cron", label: "Business of the day (15:00)", purpose: "Daily opt-in showcase pick", area: "acquire", flag: "sys_creative_publish", cycleHours: 24, idleOk: true, where: "/api/cron/botd", noTelemetry: true },
  { ...base, id: "cron:ads-lifecycle", kind: "cron", label: "Ads lifecycle cron", purpose: "Lifecycle triggers", area: "keep", cycleHours: 24, idleOk: true, where: "/api/cron/ads-lifecycle", noTelemetry: true },
  { ...base, id: "mm:scheduler", kind: "mm_hook", label: "Media Master social scheduler", purpose: "Desktop app posts/engages (runs only while the app runs; NOT in this repo's telemetry)", area: "acquire", cycleHours: 24, idleOk: true, where: "~/media-master (external)", noTelemetry: true },
];

export const CAPABILITIES: Capability[] = [...SYSTEM_CAPABILITIES, ...OTHER_CAPABILITIES];
