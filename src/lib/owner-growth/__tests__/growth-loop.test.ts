// Person merge, step-2 follow-up state machine + gate, work heartbeat, unified report. Pure functions; no real sends.
import { describe, expect, it } from "vitest";
import { findCanonical, normaliseEmail, normalisePhone, type PersonRow } from "../person";
import { followUpDraft, followUpKey, followUpState, FOLLOW_UP_AFTER_MS, FOLLOW_UP_GIVE_UP_MS, type FollowUpFacts } from "../followup";
import { enforce } from "../enforce";
import { classifyHeartbeat, remediationKey, remediationMail, remediationSuppressed, EMPTY_WORK, type HeartbeatFacts } from "../heartbeat";
import { buildUnifiedReport, compare, renderUnifiedReport, MIN_SAMPLE } from "../report";
import { buildSummary, type SummaryInput } from "../summary";
import { parseBrief } from "../contracts";

const DAY = 86_400_000;
const T = Date.parse("2026-12-10T15:00:00Z");

describe("person merge", () => {
  it("normalises email and phone", () => {
    expect(normaliseEmail(" Jane.Doe+x@Gmail.com ")).toBe("janedoe@gmail.com");
    expect(normaliseEmail("a.b@corp.com")).toBe("a.b@corp.com");
    expect(normaliseEmail("nope")).toBeNull();
    expect(normalisePhone("+1 (415) 555-0100")).toBe("4155550100");
    expect(normalisePhone("415.555.0100")).toBe("4155550100");
    expect(normalisePhone("12")).toBeNull();
  });
  const row = (id: string, source: string, o: Partial<PersonRow> = {}): PersonRow => ({ id, workspaceId: "w", mode: "live", source, contactEmail: null, contactPhone: null, receivedAt: T, mergedIntoId: null, ...o });
  it("links the later cross-source row to the earliest one (email OR phone), never the other way", () => {
    const meta = row("m", "meta_lead", { contactEmail: "Jane@x.com", receivedAt: T - 3600_000 });
    const web = row("f", "web_form", { contactPhone: "415-555-0100", contactEmail: "jane@x.com" });
    expect(findCanonical(web, [meta])).toBe("m");
    expect(findCanonical(meta, [web])).toBeNull();
    expect(findCanonical(row("g", "web_form", { contactPhone: "(415) 555 0100" }), [row("p", "meta_lead", { contactPhone: "+14155550100", receivedAt: T - 1000 })])).toBe("p");
  });
  it("does not merge same source, other mode, other workspace, old rows or no contact", () => {
    const a = row("a", "meta_lead", { contactEmail: "j@x.com", receivedAt: T - 1000 });
    expect(findCanonical(row("b", "meta_lead", { contactEmail: "j@x.com" }), [a])).toBeNull();
    expect(findCanonical(row("b", "web_form", { contactEmail: "j@x.com", mode: "test" }), [a])).toBeNull();
    expect(findCanonical(row("b", "web_form", { contactEmail: "j@x.com", workspaceId: "other" }), [a])).toBeNull();
    expect(findCanonical(row("b", "web_form", { contactEmail: "j@x.com" }), [{ ...a, receivedAt: T - 20 * DAY }])).toBeNull();
    expect(findCanonical(row("b", "web_form"), [a])).toBeNull();
  });
  it("resolves to the root when the candidate is itself a link", () => {
    const root = row("r", "meta_lead", { contactEmail: "j@x.com", receivedAt: T - 5000 });
    const link = row("l", "email_forward", { contactEmail: "j@x.com", receivedAt: T - 3000, mergedIntoId: "r" });
    expect(findCanonical(row("n", "web_form", { contactEmail: "j@x.com" }), [link, root])).toBe("r");
  });
});

describe("step-2 follow-up", () => {
  const facts = (o: Partial<FollowUpFacts> = {}): FollowUpFacts => ({
    now: T, firstReplySentAt: T - FOLLOW_UP_AFTER_MS - 60_000, firstReplyMode: "live",
    opportunity: { mode: "live", stage: "responded", consent: "unknown", contactEmail: "j@x.com", outcome: null, mergedIntoId: null },
    paused: false, suppressed: false, paidSinceFirstReply: false, personActiveSinceFirstReply: false, groupStages: ["responded"], ...o,
  });
  it("is due only 48h after the first reply, and waits before that", () => {
    expect(followUpState(facts())).toEqual({ status: "due" });
    expect(followUpState(facts({ firstReplySentAt: T - 24 * 3600_000 }))).toEqual({ status: "wait" });
    expect(followUpState(facts({ paused: true }))).toEqual({ status: "wait" });
  });
  it("is cancelled for good when replied, booked, purchased, opted out, suppressed, outcome, too late, or test data", () => {
    const reason = (o: Partial<FollowUpFacts>) => (followUpState(facts(o)) as { reason?: string }).reason;
    expect(reason({ personActiveSinceFirstReply: true })).toBe("person_replied");
    expect(reason({ opportunity: { ...facts().opportunity, stage: "booked" } })).toBe("stage_changed");
    expect(reason({ groupStages: ["responded", "booked"] })).toBe("stage_changed");
    expect(reason({ paidSinceFirstReply: true })).toBe("purchased");
    expect(reason({ opportunity: { ...facts().opportunity, consent: "opted_out" } })).toBe("opted_out");
    expect(reason({ suppressed: true })).toBe("suppressed");
    expect(reason({ opportunity: { ...facts().opportunity, outcome: "won" } })).toBe("outcome_recorded");
    expect(reason({ firstReplySentAt: T - FOLLOW_UP_GIVE_UP_MS - 1 })).toBe("too_late");
    expect(reason({ opportunity: { ...facts().opportunity, mode: "test" } })).toBe("test_data");
    expect(reason({ opportunity: { ...facts().opportunity, contactEmail: null } })).toBe("no_email");
  });
  it("has its own idempotency key, distinct from the first reply's", () => {
    expect(followUpKey("o1")).toBe("inquiry_follow_up:2:o1");
    expect(followUpKey("o1")).not.toBe("inquiry_reply:o1");
  });
  it("the nudge is short, has an out, no price and no invented facts", () => {
    const d = followUpDraft("Acme Plumbing", parseBrief({ phone: "555-1234", signature: "Sam" }), { contactName: "Jane Doe", service: "water heater", message: null });
    expect(d.text).toContain("Hi Jane,");
    expect(d.text).toContain("only reminder");
    expect(d.text).toContain("555-1234");
    expect(d.text).not.toMatch(/\$\d/);
    expect(d.subject.length).toBeLessThanOrEqual(120);
  });

  it("goes through the same gate: needs a standing rule, honours quiet hours, daily cap, suppression; and only for a 'responded' inquiry", () => {
    const policy = { id: "p", workspaceId: "w", workflow: "inquiry_follow_up", scope: "standing" as const, version: 1, status: "active", channel: "email", recipientsRule: {}, messageRules: { maxChars: 1200, allowPrices: false, allowLinks: false, forbidPhrases: [] }, spendLimitMinor: 0, maxAgeMinutes: 7 * 24 * 60, quietHours: { start: "21:00", end: "08:00", timezone: "America/New_York" }, stopTriggers: { maxSendsPerDay: 25, maxFailures24h: 3 }, exactKey: null, payloadHash: null, expiresAt: T + 30 * DAY };
    const request = { workspaceId: "w", workflow: "inquiry_follow_up", channel: "email", recipient: "j@x.com", idempotencyKey: followUpKey("o"), payloadHash: "h", message: { subject: "Following up", text: "Hi, still interested?" }, costMinor: 0, draftedUnderVersion: 1, live: true, followUp: true, anchorAt: T - 2 * DAY };
    const opportunity = { workspaceId: "w", mode: "live" as const, stage: "responded", consent: "inquiry" as "inquiry" | "opted_out", contactEmail: "j@x.com", zip: null, occurredAt: T - 3 * DAY };
    const state = { now: T, readAt: T, paused: false, suppressed: false, duplicate: false, spentThisMonthMinor: 0, sentToday: 0, recentFailures: 0, bookingUrl: null };
    const run = (o: { policy?: typeof policy | null; request?: Partial<typeof request>; opportunity?: Partial<typeof opportunity>; state?: Partial<typeof state> } = {}) =>
      enforce({ policy: o.policy === undefined ? policy : o.policy, request: { ...request, ...o.request }, opportunity: { ...opportunity, ...o.opportunity }, state: { ...state, ...o.state } });
    expect(run().decision).toBe("allow");
    // the 3-day-old inquiry is fresh because the window runs from the first reply, not from the inquiry
    expect(run({ request: { anchorAt: undefined, followUp: true } }).decision).toBe("allow"); // 3d < 7d window anyway
    expect(run({ policy: null }).decision).toBe("needs_approval");
    expect(run({ opportunity: { stage: "booked" } }).reasons).toContain("already_handled");
    const night = Date.parse("2026-12-10T03:00:00Z"); // 22:00 in New York
    expect(run({ state: { now: night, readAt: night } }).decision).not.toBe("allow");
    expect(run({ state: { sentToday: 25 } }).decision).not.toBe("allow");
    expect(run({ state: { suppressed: true } }).decision).toBe("deny");
    expect(run({ opportunity: { consent: "opted_out" } }).decision).toBe("deny");
    expect(run({ state: { duplicate: true } }).decision).toBe("deny");
  });
});

describe("work heartbeat", () => {
  const w = (n: number) => ({ ...EMPTY_WORK, marketingActions: n });
  const facts = (o: Partial<HeartbeatFacts> = {}): HeartbeatFacts => ({
    now: T, ageDays: 30, pausedByOwner: false, subscription: "active", counts7: w(0), counts14: w(0), expectsAds: false, metaConnected: true, mandateState: null,
    briefGaps: [], approvalsWaiting: 0, oldestApprovalHours: 0, policyExpired: false, inquiries14: 0, coveredBy: { teamNotice: false, winback: false }, ...o,
  });
  it("working when there is work in 7 days", () => expect(classifyHeartbeat(facts({ counts7: w(3), counts14: w(5) }))).toMatchObject({ status: "working", work7: 3, work14: 5 }));
  it("idle by design: nothing to act on, new account, paused", () => {
    expect(classifyHeartbeat(facts())).toMatchObject({ status: "idle_by_design", emailable: false });
    expect(classifyHeartbeat(facts({ ageDays: 2, briefGaps: ["one offer"], inquiries14: 3 })).status).toBe("idle_by_design");
    expect(classifyHeartbeat(facts({ pausedByOwner: true, subscription: "past_due" })).status).toBe("idle_by_design");
  });
  it("blocked with a concrete, self-service reason", () => {
    expect(classifyHeartbeat(facts({ expectsAds: true, metaConnected: false }))).toMatchObject({ status: "blocked", reason: "meta_disconnected", emailable: true, fix: { path: "/ads/team" } });
    expect(classifyHeartbeat(facts({ subscription: "past_due", counts7: w(2) }))).toMatchObject({ status: "blocked", reason: "payment_failed", fix: { path: "/ads/billing" } });
    expect(classifyHeartbeat(facts({ briefGaps: ["one offer"], inquiries14: 2 }))).toMatchObject({ status: "blocked", reason: "missing_facts" });
    expect(classifyHeartbeat(facts({ approvalsWaiting: 2, oldestApprovalHours: 100 }))).toMatchObject({ status: "blocked", reason: "approvals_waiting" });
  });
  it("is not emailed when another notice already covers it, or when we can't name the cause", () => {
    expect(classifyHeartbeat(facts({ expectsAds: true, metaConnected: false, coveredBy: { teamNotice: true, winback: false } })).emailable).toBe(false);
    expect(classifyHeartbeat(facts({ subscription: "past_due", coveredBy: { teamNotice: false, winback: true } })).emailable).toBe(false);
    const stalled = classifyHeartbeat(facts({ inquiries14: 4 }));
    expect(stalled).toMatchObject({ status: "blocked", reason: "stalled", emailable: false });
    expect(remediationSuppressed(stalled, [], T)).toBe("not_owner_fixable");
  });
  it("remediation: one per week, same reason once per 4 weeks, capped, with a stable key", () => {
    const h = classifyHeartbeat(facts({ expectsAds: true, metaConnected: false }));
    expect(remediationSuppressed(h, [], T)).toBeNull();
    expect(remediationSuppressed(h, [{ sentAt: T - 3 * DAY, reason: "payment_failed" }], T)).toBe("recent_remediation");
    expect(remediationSuppressed(h, [{ sentAt: T - 10 * DAY, reason: "meta_disconnected" }], T)).toBe("same_reason_recently");
    expect(remediationSuppressed(h, [{ sentAt: T - 10 * DAY, reason: "missing_facts" }, { sentAt: T - 20 * DAY, reason: "x" }, { sentAt: T - 40 * DAY, reason: "y" }], T)).toBe("over_cap");
    expect(remediationKey("w", "meta_disconnected", T)).toBe(remediationKey("w", "meta_disconnected", T + DAY));
    const m = remediationMail(h, { to: "o@x.com", appUrl: "https://app.test/" });
    expect(m.text).toContain("https://app.test/ads/team");
    expect(m.subject).toMatch(/Meta/);
  });
});

describe("unified report", () => {
  const sumInput = (o: Partial<SummaryInput> = {}): SummaryInput => ({
    now: T, days: 7, paused: false, hasStandingPolicy: true, opps: [], payments: [], attempts: [], pendingCreatedAt: [], costs: { feeMinor: null, feeLabel: null, trackedSpendMinor: 0, spendNote: null },
    coverage: [{ key: "web_form", label: "Website form", state: "connected", note: "" } as never, { key: "stripe", label: "Stripe", state: "connected", note: "" } as never], ...o,
  });
  const opp = (id: string, o: Record<string, unknown> = {}) => ({ id, mode: "live", stage: "responded", receivedAt: T - DAY, outcome: null, outcomeEvidence: null, outcomeLink: null, outcomeValueMinor: null, outcomeAt: null, ozzyReplied: true, ...o });
  const work = { replied: 0, followUps: 0, handedOff: 0, publishes: 0, merged: 0, medianFirstResponseMin: null };
  const input = (cur: SummaryInput, prior: SummaryInput | null, o: Record<string, unknown> = {}) => ({
    kind: "weekly" as const, businessName: "Acme", now: T, days: 7, current: buildSummary(cur), prior: prior && buildSummary(prior), platform: { current: null, prior: null }, work: { current: work, prior: null }, heartbeat: null, bySource: {}, ...o,
  });

  it("zero data is stated plainly: not enough data, nothing manufactured", () => {
    const r = buildUnifiedReport(input(sumInput(), null));
    expect(r.verdict).toBe("not_enough_data");
    expect(r.headline).toMatch(/not enough data/i);
    expect(r.numbers.find((n) => n.key === "verified_jobs")!.value).toBe("0");
    const text = renderUnifiedReport(r, { url: "https://x", footer: "f" }).text;
    expect(text).not.toMatch(/profit up|you won|great week/i);
    expect(text).toMatch(/not profit/i);
  });
  it("enough inquiries but no verified job = zero results, says so", () => {
    const opps = Array.from({ length: 6 }, (_, i) => opp(`o${i}`));
    const r = buildUnifiedReport(input(sumInput({ opps }), null));
    expect(r.verdict).toBe("zero_results");
    expect(r.learned.join(" ")).toMatch(/no paid job has been verified/);
  });
  it("a reference-linked payment is a verified result, labelled revenue, and association is kept apart", () => {
    const opps = [opp("a"), opp("b")];
    const payments = [
      { mode: "live", amountMinor: 50000, refundedMinor: 0, currency: "USD", occurredAt: T - DAY, opportunityId: "a", link: "reference" },
      { mode: "live", amountMinor: 20000, refundedMinor: 0, currency: "USD", occurredAt: T - DAY, opportunityId: "b", link: "association" },
    ];
    const r = buildUnifiedReport(input(sumInput({ opps, payments }), null));
    expect(r.verdict).toBe("results");
    expect(r.numbers.find((n) => n.key === "verified_revenue")).toMatchObject({ value: "$500", evidence: "reference_verified" });
    expect(r.numbers.find((n) => n.key === "association")).toMatchObject({ evidence: "association" });
    expect(r.numbers.every((n) => !/profit/i.test(n.label.replace("not profit", "")))).toBe(true);
  });
  it("test/practice rows never count", () => {
    const opps = Array.from({ length: 8 }, (_, i) => opp(`t${i}`, { mode: "test" }));
    expect(buildUnifiedReport(input(sumInput({ opps }), null)).numbers.find((n) => n.key === "inquiries")!.value).toBe("0");
  });
  it("prior-period comparison only with enough samples in both periods", () => {
    expect(compare(10, 5, 10, 5).text).toBe("up 100% from 5");
    expect(compare(10, 3, 10, 3)).toMatchObject({ text: null, note: expect.stringContaining("too few") });
    expect(compare(10, null, 10, 0).note).toMatch(/no earlier period/);
    expect(MIN_SAMPLE).toBe(5);
    const cur = sumInput({ opps: Array.from({ length: 8 }, (_, i) => opp(`c${i}`)) });
    const prior = sumInput({ now: T - 7 * DAY, opps: Array.from({ length: 6 }, (_, i) => opp(`p${i}`, { receivedAt: T - 8 * DAY })) });
    expect(buildUnifiedReport(input(cur, prior)).numbers[0]).toMatchObject({ change: "up 33% from 6", prior: "6" });
  });
  it("platform numbers are labelled platform-attributed and cost per lead needs a sample", () => {
    const r = buildUnifiedReport(input(sumInput(), null, { platform: { current: { spendMinor: 10000, leads: 2, days: 7, currency: "USD" }, prior: null } }));
    expect(r.numbers.find((n) => n.key === "ad_leads")).toMatchObject({ evidence: "platform_attributed", note: expect.stringContaining("needs") });
  });
  it("blockers and heartbeat reach the report", () => {
    const hb = classifyHeartbeat({ now: T, ageDays: 30, pausedByOwner: false, subscription: "active", counts7: { ...EMPTY_WORK }, counts14: { ...EMPTY_WORK }, expectsAds: true, metaConnected: false, mandateState: null, briefGaps: [], approvalsWaiting: 0, oldestApprovalHours: 0, policyExpired: false, inquiries14: 0, coveredBy: { teamNotice: false, winback: false } });
    const r = buildUnifiedReport(input(sumInput(), null, { heartbeat: hb }));
    expect(r.blockers[0]).toMatch(/Meta is disconnected/);
    expect(r.heartbeat?.status).toBe("blocked");
  });
});
