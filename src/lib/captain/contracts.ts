// Captain Ozzy: the shared contract between web (routes, chat UI) and engine (the Captain turn).
// Pure TS + zod only: the engine Dockerfile copies this file. No Prisma, no Next, no env reads at module level.
//
// One conversation, one owner. Every message the owner sends in an Ozzy chat goes to ONE Captain turn
// (AdJob `ozzy_captain_turn`) when the flag is on. Captain answers from tools (real numbers only), remembers what
// the owner corrects, hands video work to the existing Studio turn unchanged, starts ad packs, and turns anything
// that would change what the owner's money does into a PROPOSAL the owner approves with a click (owner cookie only).
//
// Storage (no schema change):
//   - turn progress  -> StudioEvent type "captain_step" (CaptainStep) and "captain_blocks" ({ blocks })
//   - final answer   -> StudioMessage.content (markdown) + attachments [{ captain: CaptainAttachment }]
//   - memory facts   -> AdsEvent name CAPTAIN_MEMORY_EVENT (props: CaptainMemoryFact)
//   - objective      -> AdsEvent name CAPTAIN_OBJECTIVE_EVENT (props: CaptainObjective), newest wins
//   - proposals      -> AdsEvent name CAPTAIN_PROPOSAL_EVENT (props: CaptainProposal); decisions -> CAPTAIN_DECISION_EVENT
//   - follow-ups     -> AdsEvent name CAPTAIN_FOLLOWUP_EVENT (props: CaptainFollowup): delegated work Captain reports back on
import { z } from "zod";
import { dailyBudgetMinor as monthlyPaceMinor, formatMoney, MAX_MONTHLY_LIMIT_MINOR, MIN_MONTHLY_LIMIT_MINOR } from "../ads/team/contracts";

export const CAPTAIN_TURN_JOB_TYPE = "ozzy_captain_turn";
/** AdsFeatureFlag key. Missing/off = the old Studio behaviour (every message is a video turn). */
export const CAPTAIN_FLAG = "sys_ozzy_captain";
/** Canary: Captain for platform admins only (User.isAdmin), so a real turn can be checked in production before CAPTAIN_FLAG
 * turns it on for every owner. Either flag on = Captain for that user. */
export const CAPTAIN_ADMINS_FLAG = "sys_ozzy_captain_admins";
/** Is Captain on for this user? `all` / `admins` are the AdsFeatureFlag values (null = missing = off). */
export function captainOnFor(flags: { all: boolean | null; admins: boolean | null }, isAdmin: boolean): boolean {
  return flags.all === true || (isAdmin && flags.admins === true);
}
/** Safety switch (EMERGENCY_FLAGS): Captain proposes, starts work and accepts approvals ONLY while this flag is explicitly on.
 * Missing or off = Captain reads and answers only (engine tools and the web approve route use the same rule). */
export const CAPTAIN_ACTIONS_FLAG = "sys_ozzy_captain_actions";
/** Safety switch (EMERGENCY_FLAGS): Captain's self-started check-ins (weekly_check, renewal_report follow-ups) run ONLY while both
 * CAPTAIN_FLAG and this flag are explicitly on. Missing or off = Captain never starts a turn on its own (engine/src/captain/checkins.ts). */
export const CAPTAIN_CHECKINS_FLAG = "sys_ozzy_captain_checkins";
/** AdsFeatureFlag: owner-approved SALES (goal "purchases") launches in the customer's own ad account. Global key, or
 * `sys_ozzy_captain_sales:<workspaceId>` for one workspace. Missing/off = purchase launches are refused exactly as before. */
export const CAPTAIN_SALES_FLAG = "sys_ozzy_captain_sales";
export function captainSalesFlagKeys(workspaceId: string): string[] {
  return [CAPTAIN_SALES_FLAG, `${CAPTAIN_SALES_FLAG}:${workspaceId}`];
}
/** Follow-up kinds Captain starts itself (a whole Captain turn, not a canned post). */
export const CAPTAIN_CHECKIN_KINDS = ["weekly_check", "renewal_report"] as const;
export type CaptainCheckinKind = (typeof CAPTAIN_CHECKIN_KINDS)[number];

export const CAPTAIN_MEMORY_EVENT = "captain_memory";
export const CAPTAIN_OBJECTIVE_EVENT = "captain_objective";
export const CAPTAIN_PROPOSAL_EVENT = "captain_proposal";
export const CAPTAIN_DECISION_EVENT = "captain_decision";
export const CAPTAIN_FOLLOWUP_EVENT = "captain_followup";
/** Owner-approved standing limits (props: OwnerLimits), newest wins. Written ONLY by the approve route for a "limits" proposal. */
export const CAPTAIN_LIMITS_EVENT = "captain_limits";

/** StudioEvent types Captain writes (added to STUDIO_EVENT_TYPES in src/lib/studio/contracts.ts). */
export const CAPTAIN_EVENT_TYPES = ["captain_step", "captain_blocks"] as const;

/** Max model steps per turn (each step = one structured model call that may run several tools). */
export const CAPTAIN_MAX_STEPS = 8;
/** Max tool calls per turn, all steps together. */
export const CAPTAIN_MAX_TOOL_CALLS = 16;
/** Proposals expire: a stale approval must never move money days later. */
export const CAPTAIN_PROPOSAL_TTL_HOURS = 72;

export const CaptainTurnPayloadSchema = z.object({
  sessionId: z.string().min(1),
  /** The owner message this turn answers. Optional ONLY for a follow-up turn (followupId set): a check-in answers no message. */
  userMessageId: z.string().min(1).optional(),
  assistantMessageId: z.string().min(1),
  /** The signed-in owner who sent the message (Captain acts only for the workspace owner). */
  userId: z.string().min(1),
  /** A follow-up turn Captain starts itself (delegated work finished, weekly check-in, renewal report). No user message is answered. */
  followupId: z.string().min(1).optional(),
}).refine((p) => p.userMessageId !== undefined || p.followupId !== undefined, { message: "userMessageId is required unless followupId is set", path: ["userMessageId"] });
export type CaptainTurnPayload = z.infer<typeof CaptainTurnPayloadSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Dates and money
// ---------------------------------------------------------------------------------------------------------------

export const RANGE_PRESETS = ["today", "yesterday", "last_7d", "last_14d", "last_30d", "last_90d", "this_month", "last_month", "maximum"] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const rangeSchema = z.union([
  z.object({ preset: z.enum(RANGE_PRESETS) }).strict(),
  z.object({ since: isoDate, until: isoDate }).strict().refine((r) => r.since <= r.until, "since must be on or before until"),
]);
export type CaptainRange = z.infer<typeof rangeSchema>;

/** Money is always minor units + ISO currency. Never a float of dollars. */
export const moneySchema = z.object({ minor: z.number().int(), currency: z.string().regex(/^[A-Z]{3}$/) });
export type Money = z.infer<typeof moneySchema>;

/** How a number is known. The UI shows this; the model must say it. */
export const EVIDENCE_LEVELS = [
  "measured", // read from Meta/Stripe/Komendly just now
  "reported", // the ad platform's own attribution (Meta says a purchase happened)
  "owner_reported", // the owner told Ozzy (booked, won)
  "linked_payment", // a payment linked to an inquiry, after refunds
  "estimate", // Ozzy's arithmetic or a planning assumption
  "unknown", // missing data: NEVER zero
] as const;
export type EvidenceLevel = (typeof EVIDENCE_LEVELS)[number];

// ---------------------------------------------------------------------------------------------------------------
// Hard daily spending maximum
// ---------------------------------------------------------------------------------------------------------------

/**
 * Meta may spend up to 75% over an ad set's daily budget on a given day (and averages it over the week).
 * https://www.jonloomer.com/qvt/increased-budget-flexibility/ . A daily budget is therefore NOT a daily maximum.
 * To keep the documented worst case at or under the owner's hard daily maximum, the daily budget we set is
 * floor(max / 1.75). A campaign spending limit (cumulative, enforced by Meta) is the backstop, and the engine's
 * spend monitor pauses when today's measured spend reaches the maximum. None of this is a guarantee from Meta:
 * the UI says so.
 */
export const META_DAILY_FLEX = 1.75;
export const META_MIN_DAILY_BUDGET_MINOR = 100;
export interface HardDailyPlan {
  ok: boolean;
  reason: string | null;
  /** The daily budget to set on Meta (minor units). */
  dailyBudgetMinor: number;
  /** Documented worst case for one day at that budget. */
  worstCaseDayMinor: number;
  /** Campaign spending limit (cumulative) = max per day x days. Meta stops delivery at this total. */
  campaignSpendCapMinor: number;
  days: number;
}
export function hardDailyPlan(dailyMaxMinor: number, days: number): HardDailyPlan {
  const bad = (reason: string): HardDailyPlan => ({ ok: false, reason, dailyBudgetMinor: 0, worstCaseDayMinor: 0, campaignSpendCapMinor: 0, days: 0 });
  if (!Number.isSafeInteger(dailyMaxMinor) || dailyMaxMinor <= 0) return bad("The daily maximum must be a positive amount.");
  if (!Number.isSafeInteger(days) || days < 1 || days > 90) return bad("Pick between 1 and 90 days.");
  const dailyBudgetMinor = Math.floor(dailyMaxMinor / META_DAILY_FLEX);
  if (dailyBudgetMinor < META_MIN_DAILY_BUDGET_MINOR) return bad("That daily maximum is below what Meta lets a campaign spend per day once its overspend allowance is counted.");
  return {
    ok: true,
    reason: null,
    dailyBudgetMinor,
    worstCaseDayMinor: Math.floor(dailyBudgetMinor * META_DAILY_FLEX),
    campaignSpendCapMinor: dailyMaxMinor * days,
    days,
  };
}

/** The owner's standing limits for anything Captain proposes. Missing = Captain can only report and draft. */
export const ownerLimitsSchema = z.object({
  /** Hard daily maximum across everything Captain runs (minor units). */
  dailyMaxMinor: z.number().int().positive(),
  /** Monthly maximum across everything Captain runs (minor units). */
  monthlyMaxMinor: z.number().int().positive(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  /** Actions the owner pre-approved (still inside the limits). Empty = every action needs a click. */
  preapproved: z.array(z.enum(["pause_underperformer", "rotate_creative"])).max(4).default([]),
  setAt: z.string(),
  setByUserId: z.string(),
});
export type OwnerLimits = z.infer<typeof ownerLimitsSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Sales (purchases) launches: shared by the engine proposal and the web approval so both compute the same numbers.
// ---------------------------------------------------------------------------------------------------------------

export interface SalesPixel { id: string; name: string; lastFiredTime: string | null; unavailable: boolean }
export const NO_PIXEL_REASON = "Your Meta ad account has no pixel, so Meta can't see which ads lead to sales. Add the Meta pixel to your online store first (in Shopify: install the Facebook & Instagram app; other stores: Meta Events Manager > Connect data > Web), then ask Ozzy again.";

/** The pixel a sales campaign optimizes for: the one the owner picked (must be on the account), or the account's only usable one. */
export function pickSalesPixel(pixels: readonly SalesPixel[], requestedId: string | null | undefined): { ok: true; pixel: SalesPixel } | { ok: false; reason: string } {
  const usable = pixels.filter((p) => !p.unavailable);
  if (requestedId) {
    const hit = usable.find((p) => p.id === requestedId);
    return hit ? { ok: true, pixel: hit } : { ok: false, reason: `Pixel ${requestedId} isn't a working pixel in your connected ad account. Pick one of your ad account's pixels and ask again.` };
  }
  if (usable.length === 1) return { ok: true, pixel: usable[0]! };
  if (!usable.length) return { ok: false, reason: NO_PIXEL_REASON };
  return { ok: false, reason: `Your ad account has ${usable.length} pixels (${usable.slice(0, 5).map((p) => `"${p.name}" ${p.id}`).join(", ")}). Tell Ozzy which one your store uses.` };
}

export interface SalesLaunchPlan {
  ok: boolean;
  reason: string | null;
  /** Monthly limit the team holds this campaign to: an existing team mandate's (shared), else the owner's monthly maximum. */
  monthlyLimitMinor: number;
  /** Total daily budget set on Meta (split over the ad sets) = the delegation's ceiling. */
  dailyBudgetMinor: number;
  /** Meta lifetime spending limit on the campaign = daily max x days. */
  campaignSpendCapMinor: number;
}
/** Numbers for a sales launch. `sharedMonthlyLimitMinor` = the active team mandate's limit when there is one. */
export function salesLaunchPlan(o: { dailyMaxMinor: number; days: number; ownerMonthlyMaxMinor: number; sharedMonthlyLimitMinor: number | null; currency: string }): SalesLaunchPlan {
  const plan = hardDailyPlan(o.dailyMaxMinor, o.days);
  const bad = (reason: string): SalesLaunchPlan => ({ ok: false, reason, monthlyLimitMinor: 0, dailyBudgetMinor: 0, campaignSpendCapMinor: 0 });
  if (!plan.ok) return bad(plan.reason ?? "That budget doesn't work.");
  const monthlyLimitMinor = o.sharedMonthlyLimitMinor ?? Math.min(o.ownerMonthlyMaxMinor, MAX_MONTHLY_LIMIT_MINOR);
  if (o.sharedMonthlyLimitMinor !== null && o.sharedMonthlyLimitMinor > o.ownerMonthlyMaxMinor) {
    return bad(`Ozzy's team already holds your ads to ${formatMoney(o.sharedMonthlyLimitMinor, o.currency)} a month, above your approved monthly maximum of ${formatMoney(o.ownerMonthlyMaxMinor, o.currency)}. Lower the team's monthly limit first.`);
  }
  const room = Math.min(monthlyLimitMinor, plan.campaignSpendCapMinor);
  if (room < MIN_MONTHLY_LIMIT_MINOR) return bad(`A sales campaign needs at least ${formatMoney(MIN_MONTHLY_LIMIT_MINOR, o.currency)} to spend so Meta can learn; this one allows ${formatMoney(room, o.currency)}. Raise the days or the daily maximum.`);
  return { ok: true, reason: null, monthlyLimitMinor, dailyBudgetMinor: Math.min(plan.dailyBudgetMinor, monthlyPaceMinor(monthlyLimitMinor)), campaignSpendCapMinor: plan.campaignSpendCapMinor };
}

// ---------------------------------------------------------------------------------------------------------------
// Tools: names + argument schemas (engine validates every call against these)
// ---------------------------------------------------------------------------------------------------------------

export const CAPTAIN_TOOLS = {
  // ---- read ----
  account_status: z.object({}).strict(),
  meta_performance: z.object({
    range: rangeSchema,
    level: z.enum(["account", "campaign", "ad"]),
    /** Keep goals apart: never crown one winner across leads and purchases. */
    goal: z.enum(["all", "leads", "purchases", "traffic", "awareness", "engagement", "other"]).default("all"),
    compareToPrevious: z.boolean().default(false),
    campaignIds: z.array(z.string().regex(/^\d{1,30}$/)).max(20).optional(),
    limit: z.number().int().min(1).max(50).default(10),
  }).strict(),
  meta_ad_detail: z.object({ adId: z.string().regex(/^\d{1,30}$/), range: rangeSchema.optional() }).strict(),
  leads: z.object({ range: rangeSchema, status: z.enum(["all", "new", "called", "booked", "won", "not_interested", "unqualified"]).default("all"), limit: z.number().int().min(1).max(25).default(10) }).strict(),
  outcomes: z.object({ range: rangeSchema }).strict(),
  business_memory: z.object({}).strict(),
  my_creative: z.object({ limit: z.number().int().min(1).max(24).default(8), sinceDays: z.number().int().min(1).max(365).default(60) }).strict(),
  activity: z.object({ sinceDays: z.number().int().min(1).max(90).default(7) }).strict(),
  // ---- internal writes (no money, no external change) ----
  remember: z.object({
    key: z.string().regex(/^[a-z][a-z0-9_:.-]{1,60}$/),
    value: z.string().min(1).max(400),
    kind: z.enum(["offer", "service", "exclude", "audience", "area", "economics", "preference", "correction", "goal"]),
  }).strict(),
  forget: z.object({ key: z.string().regex(/^[a-z][a-z0-9_:.-]{1,60}$/) }).strict(),
  mark_lead: z.object({ leadId: z.string().min(1).max(64), status: z.enum(["new", "called", "booked", "won", "not_interested", "unqualified"]), note: z.string().max(200).optional() }).strict(),
  set_objective: z.object({
    title: z.string().min(3).max(140),
    outcome: z.enum(["leads", "bookings", "purchases", "subscriptions"]),
    target: z.number().int().min(1).max(100000).optional(),
    byDate: isoDate.optional(),
    monthlyBudgetMinor: z.number().int().positive().optional(),
    service: z.string().max(100).optional(),
    area: z.string().max(140).optional(),
  }).strict(),
  // ---- delegated work (may use credits; checked by the engine) ----
  make_ads: z.object({
    brief: z.string().min(10).max(1200),
    count: z.number().int().min(1).max(10).default(3),
    /** Build from an ad that worked: Meta ad id read through meta_ad_detail. */
    fromMetaAdId: z.string().regex(/^\d{1,30}$/).optional(),
    /** Revise one of the owner's Komendly ads. */
    fromAdId: z.string().min(1).max(64).optional(),
  }).strict(),
  make_video: z.object({ brief: z.string().min(10).max(2000) }).strict(),
  // ---- proposals (owner approves with a click; nothing changes until then) ----
  propose_launch: z.object({
    title: z.string().min(3).max(120),
    goal: z.enum(["leads", "purchases"]),
    adIds: z.array(z.string().min(1).max(64)).min(1).max(6),
    dailyMaxMinor: z.number().int().positive(),
    days: z.number().int().min(1).max(90),
    area: z.string().max(200).optional(),
    landingUrl: z.string().url().max(500).optional(),
    why: z.string().min(10).max(600),
    stopRule: z.string().min(10).max(300),
    /** Sales only: the Meta pixel to optimize for (the account's only pixel is used when omitted). */
    pixelId: z.string().regex(/^\d{5,25}$/).optional(),
    /** Sales only: countries to show the ads in (ISO codes). Default US. */
    countries: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1).max(10).optional(),
  }).strict(),
  propose_change: z.object({
    metaCampaignId: z.string().regex(/^\d{1,30}$/),
    change: z.enum(["pause", "resume", "set_daily_max"]),
    dailyMaxMinor: z.number().int().positive().optional(),
    why: z.string().min(10).max(600),
  }).strict(),
  propose_delegate: z.object({
    metaCampaignId: z.string().regex(/^\d{1,30}$/),
    dailyMaxMinor: z.number().int().positive(),
    why: z.string().min(10).max(600),
  }).strict(),
  propose_limits: z.object({
    dailyMaxMinor: z.number().int().positive(),
    monthlyMaxMinor: z.number().int().positive(),
    why: z.string().min(10).max(400),
  }).strict(),
} as const;
export type CaptainToolName = keyof typeof CAPTAIN_TOOLS;
export const CAPTAIN_TOOL_NAMES = Object.keys(CAPTAIN_TOOLS) as CaptainToolName[];
export type CaptainToolArgs<T extends CaptainToolName> = z.infer<(typeof CAPTAIN_TOOLS)[T]>;
export const READ_TOOLS: readonly CaptainToolName[] = ["account_status", "meta_performance", "meta_ad_detail", "leads", "outcomes", "business_memory", "my_creative", "activity"];
export const ACTION_TOOLS: readonly CaptainToolName[] = ["make_ads", "make_video", "propose_launch", "propose_change", "propose_delegate", "propose_limits"];

/** Owner-facing label for a running tool (progress list). */
export const TOOL_LABELS: Record<CaptainToolName, string> = {
  account_status: "Checking your connections and limits",
  meta_performance: "Reading your Meta results",
  meta_ad_detail: "Looking closely at one ad",
  leads: "Checking your inquiries",
  outcomes: "Matching inquiries to bookings and payments",
  business_memory: "Remembering your business",
  my_creative: "Looking through ads I made you",
  activity: "Checking what I did while you were away",
  remember: "Saving that for next time",
  forget: "Forgetting that",
  mark_lead: "Updating the inquiry",
  set_objective: "Saving your goal",
  make_ads: "Starting new ads",
  make_video: "Handing this to the video studio",
  propose_launch: "Preparing a launch for your OK",
  propose_change: "Preparing a change for your OK",
  propose_delegate: "Preparing a hand-over for your OK",
  propose_limits: "Preparing spending limits for your OK",
};

// ---------------------------------------------------------------------------------------------------------------
// The model's structured step (one per model call)
// ---------------------------------------------------------------------------------------------------------------

/** Args travel as a JSON string so one strict JSON schema covers every tool; the engine parses + validates. */
export const captainStepOutputSchema = z.object({
  /** One short owner-facing line: what Ozzy is doing now. */
  progress: z.string().max(120),
  calls: z.array(z.object({ tool: z.enum(CAPTAIN_TOOL_NAMES as [CaptainToolName, ...CaptainToolName[]]), argsJson: z.string().max(4000) })).max(6),
  /** Final answer. When set, no calls run and the turn ends. */
  reply: z.object({
    text: z.string().min(1).max(6000),
    /** Block ids returned by tools this turn, in display order. The model never writes numbers into blocks. */
    attach: z.array(z.string().max(40)).max(8),
    /** Up to 3 next things the owner might say. */
    suggestions: z.array(z.string().min(2).max(90)).max(3),
  }).nullable(),
});
export type CaptainStepOutput = z.infer<typeof captainStepOutputSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Live progress
// ---------------------------------------------------------------------------------------------------------------

export const captainStepSchema = z.object({
  id: z.string().max(40),
  label: z.string().max(140),
  status: z.enum(["running", "done", "failed", "skipped"]),
  tool: z.enum(CAPTAIN_TOOL_NAMES as [CaptainToolName, ...CaptainToolName[]]).optional(),
  detail: z.string().max(300).optional(),
});
export type CaptainStep = z.infer<typeof captainStepSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Blocks: structured cards in an answer. Produced by tools from real data; rendered by the chat UI.
// ---------------------------------------------------------------------------------------------------------------

const metricItem = z.object({
  label: z.string().max(60),
  /** Already formatted for display ("$184", "8", "2.1%", "Unknown"). */
  value: z.string().max(40),
  /** Machine value for sorting/charts; null when unknown. */
  raw: z.number().nullable().optional(),
  /** "+12% vs previous 30 days" (formatted), or omitted. */
  delta: z.string().max(60).optional(),
  deltaTone: z.enum(["good", "bad", "neutral"]).optional(),
  evidence: z.enum(EVIDENCE_LEVELS),
  hint: z.string().max(160).optional(),
});
const rangeLabel = z.object({ since: isoDate, until: isoDate, label: z.string().max(60) });
const source = z.enum(["meta", "komendly", "stripe", "owner", "ozzy"]);

export const captainBlockSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("metrics"), id: z.string().max(40), title: z.string().max(80), range: rangeLabel.optional(), source,
    items: z.array(metricItem).min(1).max(8),
    coverage: z.object({ complete: z.boolean(), note: z.string().max(200).optional() }).optional(),
  }),
  z.object({
    kind: z.literal("table"), id: z.string().max(40), title: z.string().max(80), range: rangeLabel.optional(), source,
    columns: z.array(z.object({ key: z.string().max(30), label: z.string().max(40), align: z.enum(["left", "right"]).default("left") })).min(1).max(7),
    rows: z.array(z.record(z.string(), z.string().max(120))).max(50),
    note: z.string().max(240).optional(),
  }),
  z.object({
    kind: z.literal("ads"), id: z.string().max(40), title: z.string().max(80), range: rangeLabel.optional(), source,
    items: z.array(z.object({
      id: z.string().max(64),
      name: z.string().max(140),
      campaign: z.string().max(140).optional(),
      /** Meta creative thumbnail or Komendly asset URL (https only). */
      imageUrl: z.string().url().max(2000).optional(),
      headline: z.string().max(200).optional(),
      body: z.string().max(600).optional(),
      status: z.string().max(40).optional(),
      badge: z.enum(["best", "watch", "cut", "new", "draft"]).optional(),
      metrics: z.array(z.object({ label: z.string().max(40), value: z.string().max(40), evidence: z.enum(EVIDENCE_LEVELS) })).max(5),
    })).min(1).max(12),
    note: z.string().max(240).optional(),
  }),
  z.object({
    kind: z.literal("proposal"), id: z.string().max(40),
    /** AdsEvent id of the CaptainProposal row (the approve/decline routes take it). */
    proposalId: z.string().max(64),
    action: z.enum(["launch", "change", "delegate", "limits"]),
    title: z.string().max(120),
    summary: z.string().max(600),
    details: z.array(z.object({ label: z.string().max(40), value: z.string().max(160) })).max(10),
    /** Exact consent text the owner agrees to by approving. */
    consentText: z.string().max(1600),
    expiresAt: z.string(),
    /** Status at the time the message was written; the UI re-reads the live status. */
    status: z.enum(["pending", "approved", "declined", "expired", "executed", "failed"]),
  }),
  z.object({
    kind: z.literal("objective"), id: z.string().max(40), title: z.string().max(140),
    target: z.string().max(80).optional(), byDate: isoDate.optional(), budget: z.string().max(60).optional(),
    progress: z.array(z.object({ label: z.string().max(80), status: z.enum(["done", "running", "next", "blocked"]), detail: z.string().max(200).optional() })).max(10),
  }),
  z.object({
    kind: z.literal("work"), id: z.string().max(40),
    target: z.enum(["ads", "video"]),
    label: z.string().max(140),
    status: z.enum(["queued", "working", "ready", "failed"]),
    /** AdRun id (ads) or Studio session id (video). */
    ref: z.string().max(64).optional(),
    href: z.string().max(300).optional(),
  }),
  z.object({
    kind: z.literal("notice"), id: z.string().max(40), tone: z.enum(["info", "warning", "blocked"]),
    text: z.string().max(400),
    action: z.object({ label: z.string().max(40), href: z.string().max(300) }).optional(),
  }),
]);
export type CaptainBlock = z.infer<typeof captainBlockSchema>;
export type CaptainBlockKind = CaptainBlock["kind"];

/** One entry in StudioMessage.attachments for an assistant message Captain wrote. */
export const captainAttachmentSchema = z.object({
  captain: z.object({
    v: z.literal(1),
    steps: z.array(captainStepSchema).max(40),
    blocks: z.array(captainBlockSchema).max(8),
    suggestions: z.array(z.string().max(90)).max(3),
  }),
});
export type CaptainAttachment = z.infer<typeof captainAttachmentSchema>;
export function captainAttachment(attachments: unknown): CaptainAttachment["captain"] | null {
  if (!Array.isArray(attachments)) return null;
  for (const a of attachments) {
    const p = captainAttachmentSchema.safeParse(a);
    if (p.success) return p.data.captain;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Memory, objective, proposals, follow-ups (AdsEvent props)
// ---------------------------------------------------------------------------------------------------------------

export const captainMemoryFactSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_:.-]{1,60}$/),
  value: z.string().max(400),
  kind: CAPTAIN_TOOLS.remember.shape.kind,
  /** "owner" = said in chat (outranks everything); "site" = read from their website; "ozzy" = learned from results. */
  source: z.enum(["owner", "site", "ozzy"]),
  sessionId: z.string().nullable(),
  /** Tombstone: a later forget. */
  deleted: z.boolean().default(false),
  at: z.string(),
});
export type CaptainMemoryFact = z.infer<typeof captainMemoryFactSchema>;
/** Newest row per key wins; tombstones remove. Rows must be newest first. */
export function foldMemory(rows: ReadonlyArray<{ props: unknown }>): CaptainMemoryFact[] {
  const seen = new Set<string>();
  const out: CaptainMemoryFact[] = [];
  for (const r of rows) {
    const p = captainMemoryFactSchema.safeParse(r.props);
    if (!p.success || seen.has(p.data.key)) continue;
    seen.add(p.data.key);
    if (!p.data.deleted) out.push(p.data);
  }
  return out;
}

export const captainObjectiveSchema = CAPTAIN_TOOLS.set_objective.extend({
  status: z.enum(["active", "paused", "done", "dropped"]).default("active"),
  setAt: z.string(),
  setByUserId: z.string(),
  sessionId: z.string().nullable(),
});
export type CaptainObjective = z.infer<typeof captainObjectiveSchema>;

export const PROPOSAL_STATUSES = ["pending", "approved", "declined", "expired", "executed", "failed"] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];
export const captainProposalSchema = z.object({
  v: z.literal(1),
  action: z.enum(["launch", "change", "delegate", "limits"]),
  sessionId: z.string(),
  messageId: z.string().nullable(),
  createdByUserId: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
  title: z.string().max(120),
  summary: z.string().max(600),
  consentText: z.string().max(1600),
  /** The exact, validated arguments (the tool args after engine checks). Execution reads ONLY this. */
  args: z.record(z.string(), z.unknown()),
  /** What the engine verified when it wrote the proposal (account, currency, plan math). */
  checks: z.record(z.string(), z.unknown()),
  currency: z.string().regex(/^[A-Z]{3}$/),
  adAccountId: z.string().nullable(),
});
export type CaptainProposal = z.infer<typeof captainProposalSchema>;
export const captainDecisionSchema = z.object({
  proposalId: z.string(),
  status: z.enum(["approved", "declined", "expired", "executed", "failed"]),
  byUserId: z.string().nullable(),
  at: z.string(),
  /** Owner-facing result line ("Campaign 123 is paused on Meta"), or the failure reason. */
  note: z.string().max(400).nullable(),
  /** Provider receipts (Meta object ids, statuses read back). */
  receipts: z.record(z.string(), z.unknown()).default({}),
});
export type CaptainDecision = z.infer<typeof captainDecisionSchema>;
/** Live status of a proposal from its decision rows (newest first) and the clock. */
export function proposalStatus(p: Pick<CaptainProposal, "expiresAt">, decisionsNewestFirst: ReadonlyArray<Pick<CaptainDecision, "status">>, now: Date): ProposalStatus {
  const latest = decisionsNewestFirst[0]?.status;
  if (latest) return latest;
  return Date.parse(p.expiresAt) <= now.getTime() ? "expired" : "pending";
}

export const captainFollowupSchema = z.object({
  kind: z.enum(["ads_ready", "video_ready", "proposal_done", "weekly_check", "renewal_report"]),
  sessionId: z.string(),
  ref: z.string().max(64).nullable(),
  /** Set once Captain posted about it (idempotency). */
  postedMessageId: z.string().nullable().default(null),
  at: z.string(),
});
export type CaptainFollowup = z.infer<typeof captainFollowupSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Meta reporting (implemented in src/lib/ads/meta/core/reporting.ts; engine + web both call it)
// ---------------------------------------------------------------------------------------------------------------

export type ReportGoal = "leads" | "purchases" | "traffic" | "awareness" | "engagement" | "other";
export interface ReportRow {
  level: "account" | "campaign" | "ad";
  id: string;
  name: string;
  campaignId?: string;
  campaignName?: string;
  /** From the campaign objective / ad set optimization goal, NOT from which actions happened. */
  goal: ReportGoal;
  status?: string;
  spendMinor: number;
  impressions: number;
  clicks: number;
  leads: number;
  /** Meta-reported purchases (pixel/omni, deduplicated). Not verified payments. */
  purchases: number;
  purchaseValueMinor: number | null;
  /** Results for the row's own goal (leads for leads, purchases for purchases, link clicks for traffic...). */
  results: number;
  costPerResultMinor: number | null;
  ctr: number | null;
  thumbnailUrl?: string;
  headline?: string;
  body?: string;
}
export interface MetaReport {
  accountId: string;
  accountName: string | null;
  currency: string;
  timezone: string | null;
  since: string;
  until: string;
  level: "account" | "campaign" | "ad";
  rows: ReportRow[];
  totals: { spendMinor: number; impressions: number; clicks: number; leads: number; purchases: number; purchaseValueMinor: number | null };
  /** False when pages were cut off or rows were dropped as malformed: totals are then a floor, not the total. */
  complete: boolean;
  notes: string[];
  previous?: { since: string; until: string; totals: MetaReport["totals"]; complete: boolean };
}

// ---------------------------------------------------------------------------------------------------------------
// Web API shapes (owner cookie only; Bearer kmd_ requests are refused by these routes)
// ---------------------------------------------------------------------------------------------------------------

/** GET /api/studio/captain/state : the header, memory drawer and "while you were away" strip. */
export interface CaptainStateView {
  enabled: boolean;
  objective: CaptainObjective | null;
  limits: OwnerLimits | null;
  memory: CaptainMemoryFact[];
  pendingProposals: Array<{ id: string; title: string; action: CaptainProposal["action"]; expiresAt: string; sessionId: string }>;
  away: { since: string | null; items: Array<{ at: string; role: string; summary: string; outcome: string }> };
  meta: { connected: boolean; accountName: string | null; currency: string | null; needsReconnect: boolean };
  canSelfManage: boolean;
}
/** GET /api/studio/captain/proposals/[id] */
export interface CaptainProposalView {
  id: string;
  status: ProposalStatus;
  action: CaptainProposal["action"];
  title: string;
  summary: string;
  consentText: string;
  details: Array<{ label: string; value: string }>;
  expiresAt: string;
  decision: Pick<CaptainDecision, "status" | "at" | "note"> | null;
}
/** POST /api/studio/captain/proposals/[id]/decision. consentText must equal the stored text (the owner saw it). */
export const proposalDecisionInput = z.object({ decision: z.enum(["approve", "decline"]), consentText: z.string().max(1600) }).strict();
export type ProposalDecisionResult = { status: ProposalStatus; note: string | null };
/** POST /api/studio/captain/memory */
export const memoryEditInput = z.object({ forget: z.string().regex(/^[a-z][a-z0-9_:.-]{1,60}$/) }).strict();
