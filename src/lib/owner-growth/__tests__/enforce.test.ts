import { describe, expect, it } from "vitest";
import { enforce, inQuietHours, messageViolations, REASON_TEXT, type EnforcementInput, type PolicySnapshot } from "../enforce";

const NOW = Date.parse("2026-12-09T15:00:00Z"); // 10:00 New York
const policy = (over: Partial<PolicySnapshot> = {}): PolicySnapshot => ({
  id: "p1", workspaceId: "ws1", workflow: "inquiry_first_response", scope: "standing", version: 3, status: "active", channel: "email",
  recipientsRule: { zips: [], requireEmail: true, consent: ["inquiry", "opted_in"] },
  messageRules: { maxChars: 1200, allowPrices: false, allowLinks: false, forbidPhrases: ["guarantee"] },
  spendLimitMinor: 0, maxAgeMinutes: 60, quietHours: null, stopTriggers: { maxSendsPerDay: 10, maxRecentFailures: 3 },
  exactKey: null, payloadHash: null, expiresAt: NOW + 86_400_000, ...over,
});
const base = (over: { policy?: PolicySnapshot | null; request?: Partial<EnforcementInput["request"]>; opportunity?: Partial<NonNullable<EnforcementInput["opportunity"]>> | null; state?: Partial<EnforcementInput["state"]> } = {}): EnforcementInput => ({
  policy: over.policy === undefined ? policy() : over.policy,
  request: {
    workspaceId: "ws1", workflow: "inquiry_first_response", channel: "email", recipient: "jane@example.com", idempotencyKey: "k1", payloadHash: "h1",
    message: { subject: "Re: your inquiry", text: "Hi Jane, thanks for reaching out. We call back within one business day." },
    costMinor: 0, draftedUnderVersion: 3, live: true, ...over.request,
  },
  opportunity: over.opportunity === null ? null : { workspaceId: "ws1", mode: "live", stage: "new", consent: "inquiry", contactEmail: "Jane@Example.com", zip: "10001", occurredAt: NOW - 5 * 60_000, ...over.opportunity },
  state: { now: NOW, readAt: NOW - 1000, paused: false, suppressed: false, duplicate: false, spentThisMonthMinor: 0, sentToday: 0, recentFailures: 0, bookingUrl: null, ...over.state },
});

describe("enforce: standing policy", () => {
  it("allows a fresh, in-policy reply", () => expect(enforce(base())).toEqual({ decision: "allow", reasons: [] }));

  it("no policy = observe and draft: needs approval", () => {
    expect(enforce(base({ policy: null }))).toEqual({ decision: "needs_approval", reasons: ["no_policy"] });
  });
  it("expired or inactive policy needs approval", () => {
    expect(enforce(base({ policy: policy({ expiresAt: NOW - 1 }) })).reasons).toContain("policy_expired");
    expect(enforce(base({ policy: policy({ status: "revoked" }) })).reasons).toContain("policy_inactive");
  });
  it("policy changed since drafting needs approval", () => {
    expect(enforce(base({ request: { draftedUnderVersion: 2 } }))).toEqual({ decision: "needs_approval", reasons: ["policy_version_changed"] });
  });
  it("stale opportunity (older than maxAge) needs approval", () => {
    expect(enforce(base({ opportunity: { occurredAt: NOW - 61 * 60_000 } })).reasons).toEqual(["stale_opportunity"]);
  });
  it("stale state snapshot needs approval", () => {
    expect(enforce(base({ state: { readAt: NOW - 6 * 60_000 } })).reasons).toEqual(["stale_state"]);
  });
  it("out-of-area ZIP (or missing ZIP when the rule lists ZIPs) needs approval", () => {
    const p = policy({ recipientsRule: { zips: ["10001"], consent: ["inquiry"] } });
    expect(enforce(base({ policy: p })).decision).toBe("allow");
    expect(enforce(base({ policy: p, opportunity: { zip: "94110" } })).reasons).toEqual(["out_of_area"]);
    expect(enforce(base({ policy: p, opportunity: { zip: null } })).reasons).toEqual(["out_of_area"]);
  });
  it("unknown consent needs approval", () => {
    expect(enforce(base({ opportunity: { consent: "unknown" } })).reasons).toEqual(["consent_unclear"]);
  });
  it("quiet hours (overnight window, owner's zone) needs approval", () => {
    const p = policy({ quietHours: { start: "21:00", end: "08:00", timezone: "America/New_York" } });
    expect(enforce(base({ policy: p })).decision).toBe("allow"); // 10:00 NY
    const night = Date.parse("2026-12-10T03:00:00Z"); // 22:00 NY
    expect(enforce(base({ policy: p, state: { now: night, readAt: night }, opportunity: { occurredAt: night - 60_000 } })).reasons).toEqual(["quiet_hours"]);
  });
  it("invalid quiet-hours config fails safe (needs approval)", () => {
    expect(enforce(base({ policy: policy({ quietHours: { start: "nope" } }) })).reasons).toEqual(["quiet_hours"]);
  });
  it("message rules: price, link, forbidden phrase, length, empty", () => {
    const r = (text: string) => enforce(base({ request: { message: { subject: "Hi", text } } })).reasons;
    expect(r("It costs $150 for a visit")).toContain("message_has_price");
    expect(r("See https://evil.example/x")).toContain("message_has_link");
    expect(r("We guarantee it")).toContain("message_forbidden_phrase");
    expect(r("x".repeat(1201))).toContain("message_too_long");
    expect(r("   ")).toContain("message_empty");
  });
  it("the brief's booking link is allowed, other links are not", () => {
    const req = { message: { subject: "Hi", text: "Book here: https://book.example.com/acme." } };
    expect(enforce(base({ request: req, state: { bookingUrl: "https://book.example.com/acme" } })).decision).toBe("allow");
    expect(enforce(base({ request: req, state: { bookingUrl: "https://book.example.com/other" } })).reasons).toEqual(["message_has_link"]);
  });
  it("AI flagged handoff needs approval", () => {
    expect(enforce(base({ request: { aiHandoff: true } })).reasons).toEqual(["ai_flagged_handoff"]);
  });
  it("unparseable policy JSON falls back to the strictest reading", () => {
    const p = policy({ messageRules: "garbage", stopTriggers: { maxSendsPerDay: "x" } });
    expect(enforce(base({ policy: p, state: { sentToday: 1 } })).reasons).toContain("stop_trigger_daily_cap");
    expect(enforce(base({ policy: p, request: { message: { subject: "Hi", text: "y".repeat(700) } } })).reasons).toContain("message_too_long");
  });
});

describe("enforce: hard limits are deny, even with approval", () => {
  const exact = policy({ scope: "exact", exactKey: "k1", payloadHash: "h1", recipientsRule: {}, messageRules: {} });
  it("paused denies (standing and exact)", () => {
    expect(enforce(base({ state: { paused: true } }))).toEqual({ decision: "deny", reasons: ["paused"] });
    expect(enforce(base({ policy: exact, state: { paused: true } })).decision).toBe("deny");
  });
  it("AI asking for anything outside policy is denied", () => {
    expect(enforce(base({ request: { aiRequests: ["requested cc"] } }))).toEqual({ decision: "deny", reasons: ["ai_requested_out_of_policy"] });
    expect(enforce(base({ policy: exact, request: { aiRequests: ["requested spend"] } })).decision).toBe("deny");
  });
  it("recipient must be the person who wrote in (case-insensitive)", () => {
    expect(enforce(base({ request: { recipient: "attacker@example.com" } })).reasons).toEqual(["recipient_mismatch"]);
    expect(enforce(base({ request: { recipient: null } })).reasons).toEqual(["no_recipient"]);
  });
  it("cross-workspace policy or opportunity is denied", () => {
    expect(enforce(base({ policy: policy({ workspaceId: "ws2" }) })).reasons).toContain("workspace_mismatch");
    expect(enforce(base({ opportunity: { workspaceId: "ws2" } })).reasons).toContain("workspace_mismatch");
  });
  it("unsupported channel or a channel the policy doesn't cover is denied", () => {
    expect(enforce(base({ request: { channel: "sms" } })).reasons).toContain("channel_not_allowed");
    expect(enforce(base({ policy: policy({ channel: "sms" }) })).reasons).toContain("channel_not_allowed");
  });
  it("opt-out, suppression and duplicates are denied", () => {
    expect(enforce(base({ opportunity: { consent: "opted_out" } })).reasons).toEqual(["opted_out"]);
    expect(enforce(base({ state: { suppressed: true } })).reasons).toEqual(["suppressed"]);
    expect(enforce(base({ state: { duplicate: true } })).reasons).toEqual(["duplicate"]);
    expect(enforce(base({ policy: exact, state: { duplicate: true } })).decision).toBe("deny");
  });
  it("already-progressed opportunities are denied; handed-off ones stay approvable", () => {
    expect(enforce(base({ opportunity: { stage: "responded" } })).reasons).toEqual(["already_handled"]);
    expect(enforce(base({ policy: exact, opportunity: { stage: "handed_off" } })).decision).toBe("allow");
  });
  it("test data never sends live; dry run of test data is fine", () => {
    expect(enforce(base({ opportunity: { mode: "test" } })).reasons).toEqual(["test_data_live_send"]);
    expect(enforce(base({ opportunity: { mode: "test" }, request: { live: false } })).decision).toBe("allow");
  });
  it("budget: any cost beyond the remaining monthly limit is denied; zero-cost needs no budget", () => {
    expect(enforce(base({ request: { costMinor: 5 } })).reasons).toEqual(["over_budget"]);
    expect(enforce(base({ policy: policy({ spendLimitMinor: 100 }), request: { costMinor: 5 }, state: { spentThisMonthMinor: 95 } })).decision).toBe("allow");
    expect(enforce(base({ policy: policy({ spendLimitMinor: 100 }), request: { costMinor: 6 }, state: { spentThisMonthMinor: 95 } })).reasons).toEqual(["over_budget"]);
    expect(enforce(base({ request: { costMinor: -1 } })).reasons).toEqual(["over_budget"]);
    expect(enforce(base({ policy: null, request: { costMinor: 1 } })).decision).toBe("deny");
  });
  it("stop triggers: daily cap and recent failures", () => {
    expect(enforce(base({ state: { sentToday: 10 } })).reasons).toEqual(["stop_trigger_daily_cap"]);
    expect(enforce(base({ state: { sentToday: 9 } })).decision).toBe("allow");
    expect(enforce(base({ state: { recentFailures: 3 } })).reasons).toEqual(["stop_trigger_failures"]);
  });
  it("bad clock denies", () => {
    expect(enforce(base({ state: { now: NaN } })).reasons).toContain("clock_invalid");
    expect(enforce(base({ state: { readAt: NOW + 10 } })).reasons).toContain("clock_invalid");
  });
  it("deny wins over needs_approval and lists every hard reason once", () => {
    const r = enforce(base({ policy: null, state: { paused: true, suppressed: true }, request: { recipient: "x@y.com" } }));
    expect(r.decision).toBe("deny");
    expect(r.reasons).toEqual(["paused", "recipient_mismatch", "suppressed"]);
  });
});

describe("enforce: exact approval", () => {
  const exact = (over: Partial<PolicySnapshot> = {}) => policy({ scope: "exact", exactKey: "k1", payloadHash: "h1", ...over });
  it("allows exactly the approved payload, ignoring standing-only checks the owner already saw", () => {
    const r = enforce(base({ policy: exact(), request: { draftedUnderVersion: null, message: { subject: "Hi", text: "It's $150 a visit, see https://x.example" }, aiHandoff: true }, opportunity: { occurredAt: NOW - 9e9, consent: "unknown" } }));
    expect(r).toEqual({ decision: "allow", reasons: [] });
  });
  it("a changed payload or another key is denied", () => {
    expect(enforce(base({ policy: exact(), request: { payloadHash: "h2" } })).reasons).toEqual(["exact_mismatch"]);
    expect(enforce(base({ policy: exact(), request: { idempotencyKey: "k2" } })).reasons).toEqual(["exact_mismatch"]);
  });
  it("used or expired approvals are denied", () => {
    expect(enforce(base({ policy: exact({ status: "used" }) })).reasons).toEqual(["exact_expired"]);
    expect(enforce(base({ policy: exact({ expiresAt: NOW }) })).reasons).toEqual(["exact_expired"]);
  });
});

describe("helpers", () => {
  it("inQuietHours handles same-day and overnight windows and bad zones", () => {
    const at = (iso: string) => Date.parse(iso);
    expect(inQuietHours(at("2026-12-09T13:30:00Z"), { start: "12:00", end: "14:00", timezone: "UTC" })).toBe(true);
    expect(inQuietHours(at("2026-12-09T14:00:00Z"), { start: "12:00", end: "14:00", timezone: "UTC" })).toBe(false);
    expect(inQuietHours(at("2026-12-09T07:59:00Z"), { start: "21:00", end: "08:00", timezone: "UTC" })).toBe(true);
    expect(inQuietHours(at("2026-12-09T08:00:00Z"), { start: "21:00", end: "08:00", timezone: "UTC" })).toBe(false);
    expect(inQuietHours(NOW, { start: "21:00", end: "08:00", timezone: "Not/AZone" })).toBe(true);
  });
  it("messageViolations allows prices when the owner allows them", () => {
    expect(messageViolations({ subject: "s", text: "From $99" }, { maxChars: 500, allowPrices: true, allowLinks: false, forbidPhrases: [] })).toEqual([]);
    expect(messageViolations({ subject: "s", text: "about 200 dollars" }, { maxChars: 500, allowPrices: false, allowLinks: false, forbidPhrases: [] })).toEqual(["message_has_price"]);
  });
  it("every reason has owner-facing text", () => {
    for (const v of Object.values(REASON_TEXT)) expect(v.length).toBeGreaterThan(3);
  });
});
