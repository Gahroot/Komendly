// Owner growth service: shared shapes. Pure TS + zod (no Next/Prisma/Node imports) so engine/kly can reuse it.
// Design: docs/product/owner-growth-service.md
import { z } from "zod";

export const INQUIRY_WORKFLOW = "inquiry_first_response" as const;
/** AdsFeatureFlag that lets inquiry replies really send. Missing/off = dry run. Listed in EMERGENCY_FLAGS. */
export const INQUIRY_REPLY_FLAG = "sys_inquiry_reply";
/** Set by trusted website intake only, never copied from a form field. */
export const KOMENDLY_SITE_SOURCE = "komendly.com:first-party:v1";
/** AdsFeatureFlag for the owners' opt-in weekly results email. Missing/off = nothing is sent. Listed in EMERGENCY_FLAGS. */
export const GROWTH_DIGEST_FLAG = "sys_growth_digest";
/** AdsFeatureFlag for the work heartbeat's remediation emails ("your connection broke / payment method missing"). Missing/off = the daily check does nothing (fail closed). */
export const HEARTBEAT_FLAG = "sys_work_heartbeat";
/** AdsFeatureFlag for the renewal-period summary email (triggered by the Stripe renewal webhook). Missing/off = nothing sent. */
export const RENEWAL_REPORT_FLAG = "sys_renewal_report";
/** AdsFeatureFlag that lets the step-2 follow-up to an unanswered inquiry really send. Missing/off = dry run (recorded, nothing sent). */
export const FOLLOW_UP_FLAG = "sys_inquiry_followup";
/** Workflow + key prefix of the step-2 follow-up attempt (its own idempotency key: one per opportunity, ever). */
export const FOLLOW_UP_WORKFLOW = "inquiry_follow_up" as const;

export const OPPORTUNITY_SOURCES = ["web_form", "webhook", "email_forward", "meta_lead", "jobber", "shopify", "calcom", "quickbooks"] as const;
/** booked / cancelled / no_show / held come from a booking tool (Cal.com); quoted from an estimate (QuickBooks). */
export const OPPORTUNITY_STAGES = ["new", "responded", "handed_off", "qualified", "booked", "cancelled", "no_show", "held", "quoted", "won", "lost", "closed"] as const;
export type OpportunitySource = (typeof OPPORTUNITY_SOURCES)[number];
/** How a verified payment is tied to an opportunity. reference = an explicit id (Stripe metadata/client_reference_id,
 *  Jobber request -> job -> invoice); association = same customer email only (never counted as Ozzy's doing). */
export const OUTCOME_LINKS = ["reference", "association"] as const;
export type OutcomeLink = (typeof OUTCOME_LINKS)[number];
export const CONSENT_STATES = ["inquiry", "opted_in", "unknown", "opted_out"] as const;
export const ATTEMPT_STATES = ["drafted", "needs_approval", "approved", "sent", "confirmed", "failed", "unconfirmed", "rejected", "denied"] as const;
export type AttemptState = (typeof ATTEMPT_STATES)[number];
export type Consent = (typeof CONSENT_STATES)[number];
export type Stage = (typeof OPPORTUNITY_STAGES)[number];

/** Attempt states that may already have reached the recipient: a second send for the same key is a duplicate. */
export const REACHED_STATES: readonly AttemptState[] = ["sent", "confirmed", "unconfirmed"];
/** Attempts still waiting on something (the owner, or dispatch): Pause holds these. */
export const OPEN_STATES: readonly AttemptState[] = ["drafted", "needs_approval", "approved"];

/** MarketingAction kinds written by this service (role "leads"), the owner feed. */
export const GROWTH_ACTION_KINDS = {
  received: "inquiry_received",
  replied: "inquiry_replied",
  dryRun: "inquiry_reply_dry_run",
  needsApproval: "reply_needs_approval",
  handoff: "inquiry_handoff",
  rejected: "reply_rejected",
  denied: "reply_denied",
  paused: "growth_paused",
  resumed: "growth_resumed",
  policySet: "growth_policy_set",
  outcome: "outcome_recorded",
  paymentVerified: "payment_verified",
  sourceConnected: "source_connected",
  stageUpdated: "stage_updated",
  followUp: "inquiry_follow_up",
  followUpDryRun: "inquiry_follow_up_dry_run",
  followUpSkipped: "inquiry_follow_up_skipped",
  merged: "contact_merged",
  unmerged: "contact_unmerged",
  heartbeatBlocked: "work_blocked",
  remediationSent: "remediation_sent",
} as const;

// ---------- owner-entered payment (no provider saw it: wire to the bank, cash, check) ----------
/** owner_entered = the owner's word; bank_record = the owner also pasted the bank's wire reference / last 4 / date, so a
 *  later bank-feed adapter can match amount + date + reference and upgrade it. Both stay owner-entered (never verified). */
export const OWNER_PROOF_TYPES = ["owner_entered", "bank_record"] as const;
export const ownerPaidSchema = z.object({
  outcome: z.enum(["won", "lost", "paid"]),
  value: z.union([z.number(), z.string().max(30)]).optional().nullable(),
  /** YYYY-MM-DD, the day the money arrived. Default today. */
  paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  proofType: z.enum(OWNER_PROOF_TYPES).optional().nullable(),
  note: z.string().trim().max(500).optional().nullable(),
  /** A file name or link the owner keeps (remittance PDF, screenshot); we store the reference, not the file. */
  fileRef: z.string().trim().max(500).optional().nullable(),
  bankReference: z.string().trim().max(120).optional().nullable(),
  accountLast4: z.string().trim().regex(/^\d{4}$/, "Last 4 digits only.").optional().nullable().or(z.literal("").transform(() => null)),
});
export type OwnerPaidInput = z.infer<typeof ownerPaidSchema>;
export interface OwnerProof { type: (typeof OWNER_PROOF_TYPES)[number]; note: string | null; fileRef: string | null; bankReference: string | null; accountLast4: string | null; paidOn: string | null; enteredAt: string; enteredByUserId: string }

/** What counts as success for this business (owner picks one). */
export const SUCCESS_DEFINITIONS = ["booked_estimate", "booked_consult", "accepted_quote", "paid_job", "qualified_inquiry"] as const;
export const SUCCESS_LABELS: Record<(typeof SUCCESS_DEFINITIONS)[number], string> = {
  booked_estimate: "A booked estimate or site visit", booked_consult: "A booked consultation", accepted_quote: "An accepted quote",
  paid_job: "A paid job or invoice", qualified_inquiry: "A qualified inquiry I can call back",
};

// ---------- business brief (owner-confirmed; grounds every draft) ----------
// Text the owner confirms is clipped to its limit instead of rejected: long website copy must never block saving.
const clipped = (n: number) => z.preprocess((v) => (typeof v === "string" ? (v.trim().length > n ? `${v.trim().slice(0, n - 1).trimEnd()}…` : v.trim()) : v), z.string().max(n));
export const BUSINESS_REACH = ["local", "regional", "national", "online"] as const;
/** What kind of business this is (inferred from the website read; one tap to change). Drives the default win and first moves. */
export const BUSINESS_TYPES = ["local_service", "professional_service", "online_store"] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number];
export const briefSchema = z.object({
  businessName: clipped(120).optional(),
  services: z.array(clipped(300).pipe(z.string().min(1))).max(30).default([]),
  serviceZips: z.array(z.string().regex(/^\d{5}$/)).max(200).default([]),
  hours: clipped(300).optional(),
  responsePromise: z.string().trim().max(300).optional(), // e.g. "We call back within one business day"
  bookingUrl: z.string().url().max(500).optional(),
  handoffTopics: z.array(z.string().trim().min(1).max(80)).max(30).default([]), // e.g. "emergency", "pricing exception"
  facts: z.array(z.string().trim().min(1).max(300)).max(30).default([]), // allowed claims
  signature: z.string().trim().max(200).optional(),
  phone: z.string().trim().max(40).optional(), // the business phone replies may offer ("or call us at ...")
  // Onboarding confirmations (URL -> brief). Facts in `facts` are owner-confirmed; `sources` keeps where each came from.
  offer: clipped(300).optional(), // the ONE offer/service Ozzy leads with
  buyer: clipped(400).optional(),
  // Where customers come from. Only "local" uses a service area / ZIP rules; online, national and global businesses skip it.
  reach: z.enum(BUSINESS_REACH).optional(),
  businessType: z.enum(BUSINESS_TYPES).optional(),
  successDefinition: z.enum(SUCCESS_DEFINITIONS).optional(),
  serviceArea: clipped(300).optional(), // plain words ("Austin metro"); ZIPs above are what the rules check
  capacityPerWeek: z.number().int().min(0).max(10_000).optional(), // new jobs/consults the owner can take a week
  sources: z.array(z.object({ text: z.string().max(300), url: z.string().max(500) })).max(60).default([]),
});
export type Brief = z.infer<typeof briefSchema>;
export function parseBrief(raw: unknown): Brief {
  const r = briefSchema.safeParse(raw ?? {});
  return r.success ? r.data : briefSchema.parse({});
}

// ---------- policy rules ----------
export const recipientsRuleSchema = z.object({
  zips: z.array(z.string().regex(/^\d{5}$/)).max(200).default([]), // empty = any ZIP (or no ZIP given)
  requireEmail: z.boolean().default(true),
  consent: z.array(z.enum(CONSENT_STATES)).default(["inquiry", "opted_in"]),
});
export const messageRulesSchema = z.object({
  maxChars: z.number().int().min(100).max(4000).default(1200),
  allowPrices: z.boolean().default(false),
  allowLinks: z.boolean().default(false), // the brief's booking URL is always allowed
  forbidPhrases: z.array(z.string().trim().min(2).max(80)).max(50).default([]),
});
export const quietHoursSchema = z.object({
  start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  timezone: z.string().min(1).max(64),
});
export const stopTriggersSchema = z.object({
  maxSendsPerDay: z.number().int().min(1).max(500).default(25),
  maxRecentFailures: z.number().int().min(1).max(20).default(3),
});
export type RecipientsRule = z.infer<typeof recipientsRuleSchema>;
export type MessageRules = z.infer<typeof messageRulesSchema>;
export type QuietHours = z.infer<typeof quietHoursSchema>;
export type StopTriggers = z.infer<typeof stopTriggersSchema>;

/** Owner's standing-policy form for the inquiry workflow. */
export const standingPolicyInputSchema = z.object({
  autoSend: z.boolean(), // false = every reply waits for approval (observe + draft)
  zips: z.array(z.string().regex(/^\d{5}$/)).max(200).default([]),
  quietHours: quietHoursSchema.nullable().default(null),
  maxSendsPerDay: z.number().int().min(1).max(500).default(25),
  allowPrices: z.boolean().default(false),
  forbidPhrases: z.array(z.string().trim().min(2).max(80)).max(50).default([]),
  expiresInDays: z.number().int().min(1).max(365).default(90),
  agreed: z.literal(true),
});
export type StandingPolicyInput = z.infer<typeof standingPolicyInputSchema>;

export const PILOT_SEND_FLAG = "sys_komendly_website_first_reply";
export const PILOT_DAILY_LIMIT = 5;
export const PILOT_SCOPE = 'komendly:pricing:first:v1';
export function pilotApprovalText(cap:number, expiresOn:string, quiet:QuietHours|null) {
  const hours = quiet ? ` No replies from ${quiet.start} to ${quiet.end} (${quiet.timezone}).` : '';
  return `I authorize Ozzy to send one first email reply per new question submitted on Komendly.com’s pricing page by a visitor with a verified email who asks for a reply. Limit: ${cap} per 24 hours until ${expiresOn}.${hours} No follow-ups, marketing, price quotes or spending. I can pause or revoke this rule at any time.`;
}

export function standingApprovalText(o: { businessName: string; zips: string[]; maxSendsPerDay: number; expiresOn: string; quietHours: QuietHours | null }): string {
  const area = o.zips.length ? `from ${o.zips.length} ZIP code${o.zips.length === 1 ? "" : "s"} in my service area` : "from anyone";
  const quiet = o.quietHours ? ` It will not send between ${o.quietHours.start} and ${o.quietHours.end} (${o.quietHours.timezone}).` : "";
  return `I allow Ozzy to email a first reply to new website inquiries ${area} for ${o.businessName}, using only facts from my business brief, at most ${o.maxSendsPerDay} a day, until ${o.expiresOn}.${quiet} Anything else (prices, out-of-area, urgent or unclear requests) comes to me first. I can pause this at any time.`;
}

// ---------- inbound payload (public endpoint) ----------
const str = (max: number) => z.string().trim().max(max).optional();
export const inboundSchema = z.object({
  id: str(200), // the sender's id for this submission (dedupe); else we hash the content
  name: str(200),
  email: z.string().trim().max(320).email().optional().or(z.literal("").transform(() => undefined)),
  phone: str(50),
  zip: str(20),
  service: str(200),
  message: str(5000),
  occurredAt: z.union([z.string().max(64), z.number()]).optional(),
  test: z.union([z.boolean(), z.literal("true"), z.literal("false"), z.literal("1"), z.literal("0")]).optional(),
  consent: z.enum(CONSENT_STATES).optional(),
  source: z.enum(["web_form", "webhook", "email_forward"]).optional(),
  fields: z.record(z.string().max(100), z.string().max(2000)).optional(),
});
export type InboundPayload = z.infer<typeof inboundSchema>;

export interface NormalizedOpportunity {
  source: OpportunitySource;
  sourceObjectId: string;
  mode: "live" | "test";
  consent: Consent;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  zip: string | null;
  service: string | null;
  message: string | null;
  details: Record<string, string>;
  occurredAt: number;
}

// ---------- AI draft ----------
export const draftSchema = z.object({
  handoff: z.boolean(),
  handoffReason: z.string().max(300).default(""),
  subject: z.string().trim().min(1).max(160),
  text: z.string().trim().min(1).max(4000),
  factsUsed: z.array(z.string().max(300)).max(20).default([]),
});
export type Draft = z.infer<typeof draftSchema>;
