import { z } from 'zod';
import {
  INQUIRY_WORKFLOW, PILOT_DAILY_LIMIT, parseBrief, quietHoursSchema,
  type Brief, type NormalizedOpportunity, type QuietHours,
} from './contracts';
import { holdingReply, ruleHandoff } from './draft';
import { enforce, localMinutes, REASON_TEXT, type Decision, type PolicySnapshot } from './enforce';

export interface RehearsalInput {
  history: { message: string; at: string }[];
  brief: Brief;
  cap: number;
  quietHours: QuietHours | null;
}

const DAY = 86_400_000;
const timestamp = z.iso.datetime({ offset: true });
// Fixed instants, including a burst above the pilot maximum and a later recovery.
const sample = [
  { at: '2026-06-29T16:00:00Z', message: 'Can my team try the plan before we subscribe?' },
  { at: '2026-06-27T17:10:00Z', message: 'Can we switch plans later?' },
  { at: '2026-06-27T17:00:00Z', message: 'Does the trial include video?' },
  { at: '2026-06-27T16:40:00Z', message: 'Can I invite a teammate?' },
  { at: '2026-06-27T16:20:00Z', message: 'Do credits carry over?' },
  { at: '2026-06-27T16:00:00Z', message: 'How do I change my billing email?' },
  { at: '2026-06-27T15:40:00Z', message: 'Which plan includes testimonials?' },
  { at: '2026-06-27T03:00:00Z', message: 'How does the trial work?' },
  { at: '2026-05-15T23:00:00Z', message: 'Urgent, I need help with my subscription.' },
  { at: '2026-04-01T12:00:00Z', message: 'How much would the annual plan cost?' },
];

export interface RehearsalPreview {
  decision: Decision;
  reasons: string[];
  subject: string;
  text: string;
  usedBefore: number;
}

function counts() {
  return { eligible: 0, handoffs: 0, blocked: 0, quietHandoffs: 0, limitBlocks: 0 };
}

// A new, isolated rolling window per scenario. Nothing is reserved outside this call.
function scenario(brief: Brief, cap: number, quietHours: QuietHours | null) {
  const policy: PolicySnapshot = {
    id: 'simulation', workspaceId: 'simulation', workflow: INQUIRY_WORKFLOW, channel: 'email',
    scope: 'standing', status: 'active', version: 1, exactKey: null, payloadHash: null, expiresAt: null,
    recipientsRule: { consent: ['inquiry'] }, spendLimitMinor: 0, maxAgeMinutes: 24 * 60,
    messageRules: { maxChars: 1200, allowPrices: false, allowLinks: false },
    quietHours, stopTriggers: { maxSendsPerDay: cap, maxRecentFailures: 3 },
  };
  const totals = counts();
  const slots: number[] = [];
  function preview(message: string, now: number): RehearsalPreview {
    // pipeline.prepareDispatch includes the exact 24-hour boundary (gte).
    while (slots.length && slots[0] < now - DAY) slots.shift();
    const usedBefore = slots.length;
    const inquiry: NormalizedOpportunity = {
      source: 'web_form', mode: 'test', sourceObjectId: 'simulation', consent: 'inquiry',
      contactEmail: 'visitor@example.invalid', contactPhone: null, contactName: null,
      zip: null, service: null, details: {}, occurredAt: now, message,
    };
    const { subject, text } = holdingReply(brief.businessName?.trim() || 'our team', brief, inquiry);
    const handoff = ruleHandoff(inquiry, brief);
    // Test the rules on example wording, assuming a successful draft with no extra
    // model flags. A real AI fallback itself requires review; this isn't dispatch.
    const { decision, reasons } = enforce({
      policy,
      request: {
        workspaceId: policy.workspaceId, workflow: policy.workflow, channel: policy.channel,
        recipient: inquiry.contactEmail, live: false, message: { subject, text }, costMinor: 0,
        idempotencyKey: 'simulation', payloadHash: 'simulation', draftedUnderVersion: policy.version,
        aiHandoff: Boolean(handoff),
      },
      opportunity: { workspaceId: policy.workspaceId, stage: 'new', mode: inquiry.mode, consent: inquiry.consent,
        contactEmail: inquiry.contactEmail, zip: inquiry.zip, occurredAt: now },
      state: { now, readAt: now, sentToday: usedBefore, paused: false, suppressed: false, duplicate: false,
        spentThisMonthMinor: 0, recentFailures: 0, bookingUrl: brief.bookingUrl },
    });
    if (decision === 'allow') {
      slots.push(now);
      totals.eligible++;
    } else if (decision === 'deny') totals.blocked++;
    else totals.handoffs++;
    if (reasons.includes('quiet_hours')) totals.quietHandoffs++;
    if (reasons.includes('stop_trigger_daily_cap')) totals.limitBlocks++;
    return { decision, subject, text, usedBefore, reasons: reasons.map(reason =>
      reason === 'ai_flagged_handoff' && handoff ? handoff : REASON_TEXT[reason]) };
  }
  return { totals, preview };
}

/** Redacted pricing history in, hypothetical first-reply decisions out. No clock or saved policy lookup. */
export function rehearse({ history, brief, cap, quietHours }: RehearsalInput) {
  const isSample = history.length === 0;
  const source = isSample ? sample : history;
  // Reverse first for equal timestamps: input is newest first. Do not spread any
  // other fields (such as historical outcomes) into this counterfactual.
  const events = source.slice().reverse().flatMap(({ message, at }) => {
    const now = timestamp.safeParse(at).success ? Date.parse(at) : NaN;
    return now > 0 && message.trim() ? [{ message, at, now }] : [];
  }).sort((a, b) => a.now - b.now);
  const start = (events.at(-1)?.now ?? 0) - 90 * DAY;
  const error = !Number.isInteger(cap) || cap < 1 || cap > PILOT_DAILY_LIMIT
    ? `Choose a whole number from 1 to ${PILOT_DAILY_LIMIT} for the 24-hour limit.`
    : quietHours && (!quietHoursSchema.safeParse(quietHours).success || localMinutes(1, quietHours.timezone) === null)
      ? 'Check the quiet hours and choose a valid time zone.' : null;
  // No saved or historical settings are available. Keep name and business type
  // constant so the comparison isolates the owner's customizations.
  const basic = scenario(parseBrief({ businessName: brief.businessName, businessType: brief.businessType }), PILOT_DAILY_LIMIT, null);
  const draft = scenario(brief, cap, quietHours);
  const recent = events.filter(event => event.now >= start);
  const rows = (error ? [] : recent).map(({ message, at, now }) => {
    const before = basic.preview(message, now);
    const after = draft.preview(message, now);
    const added = after.reasons.filter(reason => !before.reasons.includes(reason));
    const removed = before.reasons.filter(reason => !after.reasons.includes(reason));
    const wordingChanged = before.subject !== after.subject || before.text !== after.text;
    const changed = before.decision !== after.decision || added.length > 0 || removed.length > 0 || wordingChanged;
    return { at, message, before, after, added, removed, wordingChanged, changed };
  }).reverse();
  return {
    isSample, error, skipped: source.length - recent.length, basic: basic.totals, draft: draft.totals,
    changed: rows.filter(row => row.changed).length, rows,
  };
}

export type RehearsalResult = ReturnType<typeof rehearse>;
