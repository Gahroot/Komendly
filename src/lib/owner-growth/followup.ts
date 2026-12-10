// Owner growth service: step-2 follow-up to an inquiry nobody answered. Pure TS (engine COPYs it).
// Hormozi, $100M Leads / Money Models: speed and persistence win, so the first reply goes in minutes and ONE short nudge goes
// ~2 days later if there was no sign of life. Never spam: one nudge per person, ever, through the same enforce() gate as the
// first reply (consent, quiet hours, daily cap, suppression), cancelled the moment the person replied, booked, paid or opted out.
import { FOLLOW_UP_WORKFLOW, type Brief } from "./contracts";
import { describeRequest } from "./draft";
import { inQuietHours } from "./enforce";
import type { QuietHours } from "./contracts";

/** The nudge is due this long after the first reply went out... */
export const FOLLOW_UP_AFTER_MS = 48 * 3_600_000;
/** ...and is dropped (too late to be useful) this long after it. */
export const FOLLOW_UP_GIVE_UP_MS = 6 * 86_400_000;
/** The follow-up policy's freshness window is measured from the first reply, so it must cover the whole window above. */
export const FOLLOW_UP_MAX_AGE_MINUTES = 7 * 24 * 60;

export const followUpKey = (opportunityId: string) => `${FOLLOW_UP_WORKFLOW}:2:${opportunityId}`;

export type FollowUpSkip =
  | "stage_changed" | "outcome_recorded" | "opted_out" | "suppressed" | "no_email" | "purchased" | "person_replied" | "too_late" | "test_data" | "workspace_paused";

export interface FollowUpFacts {
  now: number;
  /** The first reply: when it reached them (sentAt). */
  firstReplySentAt: number | null;
  firstReplyMode: string;
  opportunity: { mode: string; stage: string; consent: string; contactEmail: string | null; outcome: string | null; mergedIntoId: string | null };
  paused: boolean;
  /** Any email of the same person (the whole merged group) is on the do-not-contact list. */
  suppressed: boolean;
  /** A payment from this person (same email) that arrived after the first reply. */
  paidSinceFirstReply: boolean;
  /** Another inquiry from the same person arrived after the first reply (they wrote again: a human should answer, not a nudge), or any group member progressed. */
  personActiveSinceFirstReply: boolean;
  /** Stages of the person's whole merged group. */
  groupStages: string[];
}

/**
 * "wait" = not yet (try again next tick); a skip reason = cancelled for good (recorded once, never retried).
 * Only a real first reply that reached a live inquiry can be followed up.
 */
export function followUpState(f: FollowUpFacts): { status: "due" } | { status: "wait" } | { status: "cancel"; reason: FollowUpSkip } {
  const o = f.opportunity;
  if (f.paused) return { status: "wait" };
  if (o.mode !== "live" || f.firstReplyMode !== "live") return { status: "cancel", reason: "test_data" };
  if (f.firstReplySentAt === null) return { status: "wait" };
  if (o.consent === "opted_out") return { status: "cancel", reason: "opted_out" };
  if (f.suppressed) return { status: "cancel", reason: "suppressed" };
  if (!o.contactEmail) return { status: "cancel", reason: "no_email" };
  if (o.outcome) return { status: "cancel", reason: "outcome_recorded" };
  if (f.paidSinceFirstReply) return { status: "cancel", reason: "purchased" };
  // The owner (or Cal.com, Jobber, a payment) moved it past "responded": booked, qualified, won, lost, handed off...
  if (o.stage !== "responded" || f.groupStages.some((s) => s !== "responded" && s !== "new")) return { status: "cancel", reason: "stage_changed" };
  if (f.personActiveSinceFirstReply) return { status: "cancel", reason: "person_replied" };
  if (f.now - f.firstReplySentAt >= FOLLOW_UP_GIVE_UP_MS) return { status: "cancel", reason: "too_late" };
  if (f.now - f.firstReplySentAt < FOLLOW_UP_AFTER_MS) return { status: "wait" };
  return { status: "due" };
}

/** Owner-facing words for a cancellation. */
export const SKIP_TEXT: Record<FollowUpSkip, string> = {
  stage_changed: "it was already handled", outcome_recorded: "a result was recorded", opted_out: "they opted out", suppressed: "they're on your do-not-contact list",
  no_email: "no email address", purchased: "they already paid", person_replied: "they wrote again", too_late: "it was too late to be useful", test_data: "test data", workspace_paused: "Ozzy is paused",
};

const clip = (s: string | null | undefined, n: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

/**
 * The nudge. Deterministic (no AI): short, one question, an easy out, the brief's booking link / phone only if set,
 * no price, no urgency tricks, no claim beyond "we wrote to you about your inquiry".
 */
export function followUpDraft(businessName: string, brief: Brief, inquiry: { contactName: string | null; service: string | null; message: string | null }): { subject: string; text: string } {
  const first = clip(inquiry.contactName, 60).split(" ")[0];
  const what = describeRequest(inquiry, brief);
  const reach = [brief.bookingUrl ? `If it's easier, you can pick a time here: ${brief.bookingUrl}` : null, brief.phone ? `${brief.bookingUrl ? "Or" : "You can also"} call us at ${brief.phone}.` : null].filter(Boolean).join("\n");
  const lines = [
    `Hi${first ? ` ${first}` : ""},`,
    "",
    `I wanted to follow up on your message to ${businessName}${what ? ` about ${what}` : ""}. Are you still looking for help with this?`,
    "",
    "If you are, just reply with anything that would help us get you an accurate answer, like the address or ZIP and when you'd like it done.",
    reach || null,
    "",
    "If now isn't the right time, no problem at all. This is the only reminder we'll send.",
    "",
    brief.signature || businessName,
  ].filter((l) => l !== null) as string[];
  return { subject: what ? `Following up: ${what.charAt(0).toUpperCase()}${what.slice(1)}`.slice(0, 120) : `Following up on your inquiry to ${businessName}`, text: lines.join("\n") };
}

/** True when the policy's quiet hours cover `now` (the job then just waits for the next tick; enforce() re-checks at send time). */
export const inPolicyQuietHours = (now: number, q: QuietHours | null): boolean => (q ? inQuietHours(now, q) : false);

/** The exact text the owner agrees to for a standing follow-up rule. */
export function followUpApprovalText(o: { businessName: string; maxSendsPerDay: number; expiresOn: string; quietHours: QuietHours | null }): string {
  const quiet = o.quietHours ? ` It will not send between ${o.quietHours.start} and ${o.quietHours.end} (${o.quietHours.timezone}).` : "";
  return `I allow Ozzy to send ONE short follow-up email, about 2 days after its first reply, to a person who wrote to ${o.businessName} and hasn't answered, using only facts from my business brief. It counts toward the same limit of ${o.maxSendsPerDay} emails a day, runs until ${o.expiresOn}, and is cancelled if they reply, book, pay or opt out.${quiet} I can pause this at any time.`;
}
