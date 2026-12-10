import { describe, expect, it } from "vitest";
import { blockerFor, planBlocker } from "../blockers";
import { findPii, redactForModel, safeLabel, scrubText } from "../redact";
import { AUTH_REQUEST_KIND, AUTH_RESOLVED_KIND, buildWorkspaceView, derivePendingRequests, previewAction, type PreviewContext, type WorkspaceInputs } from "../workspace";

// Everything personal the loaders return for a real account. None of it may reach model-facing output.
const PII = { name: "Jane Doe", email: "jane.doe@example.com", phone: "(555) 010-9999", message: "My basement is flooding, call me after 5pm about the quote", ownerEmail: "owner@bizco.test", leadEmail: "leads@bizco.test" };
const PII_NEEDLES = [PII.name, PII.email, PII.phone, "basement is flooding", PII.ownerEmail, PII.leadEmail, "555"];

function inputs(over: Partial<WorkspaceInputs> = {}): WorkspaceInputs {
  const team = {
    hired: true, businessName: "Acme Plumbing", statusLine: "Running.",
    meta: { access: "ok", connected: true, selection: null, accounts: null, adAccountName: "Acme Ads", pageName: "Acme", currency: "USD", readiness: { ok: true, issues: [] }, partner: { offered: false, businessId: null, viaPartner: false, requested: false } },
    mandate: { status: "active", state: "live", stateReason: null, monthlyLimitMinor: 60_000, currency: "USD", zips: ["78701", "78702"], leadEmail: PII.leadEmail, privacyUrl: null, adAccountId: "act_1", pageId: "p1", authorizedAt: "2026-12-01T00:00:00.000Z", authorizationText: `I authorize ${PII.ownerEmail}`, termsVersion: "v1", launchedAt: "2026-12-02T00:00:00.000Z", campaignId: "c1" },
    numbers: {
      month: "2026-12",
      spend: { value: 12_000, certainty: "measured", note: "from Meta" }, projected: { value: 40_000, certainty: "estimated" },
      metaLeads: { value: 6, certainty: "measured" }, leadsReceived: { value: 5, certainty: "measured" }, costPerLead: { value: 2400, certainty: "measured" },
    },
    // Real summaries carry names: "New lead: Jane Doe" and "You marked Jane Doe as won".
    feed: [
      { id: "a1", role: "leads", roleLabel: "Leads", byOwner: false, kind: "lead_received", summary: `New lead: ${PII.name} (${PII.email}, ${PII.phone})`, outcome: "done", at: "2026-12-09T10:00:00.000Z" },
      { id: "a2", role: "analyst", roleLabel: "Analyst", byOwner: false, kind: "ad_paused", summary: `Paused an ad that cost $90 with no leads. Call ${PII.phone} if unsure.`, outcome: "done", at: "2026-12-09T09:00:00.000Z" },
      { id: "a3", role: "director", roleLabel: "You", byOwner: true, kind: "outcome_recorded", summary: `You marked ${PII.name} as won ($800).`, outcome: "done", at: "2026-12-08T09:00:00.000Z" },
    ],
    leads: [],
  };
  const growth = {
    paused: false, businessName: "Acme Plumbing",
    brief: { businessName: "Acme Plumbing", services: ["Drain cleaning"], serviceZips: ["78701"], handoffTopics: ["emergency"], facts: ["Licensed"], sources: [], offer: "Drain cleaning", reach: "local", businessType: "local_service", successDefinition: "booked_estimate", phone: PII.phone },
    policy: null,
    onboarding: { briefConfirmed: true, gaps: [] },
    results: { windowDays: 30, inquiries: 12, testInquiries: 2, replied: 9, handedOff: 1, medianFirstResponseMin: 4, verified: { won: 1, valueMinor: 90_000 }, ownerEntered: { won: 2, lost: 1, valueMinor: 150_000 }, ownerBankRecord: { won: 1, valueMinor: 50_000 }, pipeline: { new: 3, qualified: 2 }, openOpportunities: [{ name: PII.name, email: PII.email, phone: PII.phone, message: PII.message }] },
    proof: { channels: [{ key: "web_form", label: "Web form", gives: "Inquiries", state: "connected", lastEventAt: null, note: "Receiving", covers: [] }, { key: "stripe", label: "Stripe", gives: "Verified payments", state: "not_connected", lastEventAt: null, note: "Not connected", covers: [] }], summary: { currency: "USD", verified: { outcomes: 1, cashMinor: 90_000, refundedMinor: 0 } } },
    connections: { calcom: { webhookSecret: "whsec_SECRET", webhookUrl: "https://x/webhook/SECRET" }, quickbooks: null },
    needsApproval: [{ id: "att1", state: "needs_approval", mode: "live", createdAt: "2026-12-09T11:00:00.000Z", reasons: ["First reply to a new contact"], recipient: PII.email, subject: "Re: flooding", text: PII.message, opportunity: { stage: "new", name: PII.name, email: PII.email } }],
  };
  return {
    now: new Date("2026-12-10T12:00:00Z"), workspace: { id: "ws1" }, plan: { hasTeam: true, paid: true },
    team: team as unknown as WorkspaceInputs["team"], growth: growth as unknown as WorkspaceInputs["growth"],
    autopilot: { enabled: true, focus: "Fill the January calendar", nextDrop: "Next drop: Monday 9am" }, authRequests: [], knownPii: [PII.name, PII.email, PII.phone, PII.ownerEmail, PII.leadEmail],
    ...over,
  };
}

describe("redaction (no PII in model-facing output)", () => {
  it("masks emails/phones and drops PII keys, deeply", () => {
    const out = redactForModel({ a: { email: "x@y.com", phone: "555-010-9999", name: "Jane", ok: 1, note: "mail jane@x.com or +1 (555) 010-9999 on 2026-12-10T10:00:00Z" }, list: [{ message: "hi", recipient: "x@y.com", stage: "new" }] });
    expect(out).toEqual({ a: { ok: 1, note: "mail [email removed] or [phone removed] on 2026-12-10T10:00:00Z" }, list: [{ stage: "new" }] });
  });
  it("keeps ids, ISO timestamps and money-ish numbers intact", () => {
    const v = { id: "cmxhw5trq0002o8fyb0tn8w4y", at: "2026-12-10T13:29:41.687Z", day: "2026-12-10", month: "2026-12", note: "spent $12,000.50 of $600" };
    expect(redactForModel(v)).toEqual(v);
  });
  it("gives lead/inquiry kinds a fixed sentence, never the stored summary", () => {
    for (const k of ["lead_received", "inquiry_received", "inquiry_replied", "outcome_recorded", "reply_needs_approval", "inquiry_handoff"]) {
      expect(safeLabel(k, `Jane Doe ${PII.email}`)).not.toMatch(/Jane|@/);
    }
  });
  it("scrubText masks known values", () => {
    expect(scrubText("Ask Jane Doe about it", ["Jane Doe"])).toBe("Ask [removed] about it");
  });
});

describe("buildWorkspaceView", () => {
  const view = buildWorkspaceView(inputs());
  const json = JSON.stringify(view);

  it("contains no lead/contact name, email, phone or message anywhere", () => {
    for (const n of PII_NEEDLES) expect(json.toLowerCase(), n).not.toContain(n.toLowerCase());
    expect(findPii(view, PII_NEEDLES)).toEqual([]);
  });
  it("still carries counts, ids, stages and outcomes", () => {
    expect(view.pending[0]).toMatchObject({ id: "att1", type: "reply_approval", state: "needs_approval", stage: "new", needs: "owner" });
    expect(view.results.pipeline).toEqual({ new: 3, qualified: 2 });
    expect(view.activity.map((a) => [a.id, a.kind, a.outcome])).toEqual([["a1", "lead_received", "done"], ["a2", "ad_paused", "done"], ["a3", "outcome_recorded", "done"]]);
    expect(view.activity[1]!.label).toContain("Paused an ad");
    expect(view.activity[1]!.label).not.toContain("555");
  });
  it("never exposes webhook secrets or the inbound link", () => {
    expect(json).not.toContain("SECRET");
    expect(json).not.toContain("webhook");
  });
  it("labels every result with an evidence class and never upgrades owner-entered or estimated numbers", () => {
    const by = Object.fromEntries(view.results.metrics.map((x) => [x.key, x.evidence]));
    expect(by).toMatchObject({ inquiries: "system_recorded", test_inquiries: "test", verified_cash: "verified", owner_won: "owner_entered", owner_value: "owner_entered", owner_bank_record: "owner_entered", ads_leads_reported: "platform_reported", ads_leads_received: "system_recorded", ads_cost_per_lead: "estimated" });
    expect(view.spend).toMatchObject({ monthlyLimitMinor: 60_000, remainingMinor: 48_000 });
    expect(view.spend.spent.evidence).toBe("platform_reported");
    expect(view.spend.projected.evidence).toBe("estimated");
  });
  it("derives the objective, authority and pause state; an assistant can pause but never grant", () => {
    expect(view.objective).toMatchObject({ source: "brief", successDefinition: "booked_estimate", derived: true, autopilotFocus: "Fill the January calendar" });
    expect(view.authority).toMatchObject({ agentCanPause: true, agentCanGrant: false, ads: { monthlyLimitMinor: 60_000, zipCount: 2 } });
    expect(view.pause).toMatchObject({ paused: false, resumeBy: "owner_on_web" });
    const paused = buildWorkspaceView(inputs({ growth: { ...inputs().growth, paused: true } }));
    expect(paused.pause).toMatchObject({ paused: true, inquiryReplies: { paused: true }, ads: { paused: false } });
  });
  it("reports connection health", () => {
    expect(view.connections.find((c) => c.provider === "meta")?.state).toBe("connected");
    expect(view.connections.find((c) => c.provider === "stripe")?.state).toBe("not_connected");
  });
  it("returns a plan blocker with no entitlement", () => {
    const v = buildWorkspaceView(inputs({ plan: { hasTeam: false, paid: false } }));
    expect(v.plan.entitlement).toBe("none");
    expect(v.blockers[0]).toMatchObject({ blocker_type: "plan", code: "needs_plan", self_service_url: "https://www.komendly.com/pricing" });
  });
});

describe("pending authorization requests", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  const row = (id: string, kind: string, daysAgo: number, evidence: unknown = {}) => ({ id, kind, role: "director", summary: "s", outcome: "skipped", evidence, createdAt: new Date(now.getTime() - daysAgo * 86_400_000) });
  it("pending = requested, not resolved, not expired", () => {
    const rows = [
      row("r1", AUTH_REQUEST_KIND, 1, { requestKind: "spend_limit", monthlyLimitMinor: 90_000 }),
      row("r2", AUTH_REQUEST_KIND, 2),
      row("x2", AUTH_RESOLVED_KIND, 1, { decisionId: "r2" }),
      row("r3", AUTH_REQUEST_KIND, 30),
    ];
    const p = derivePendingRequests(rows, now);
    expect(p.map((r) => r.id)).toEqual(["r1"]);
    expect(p[0]).toMatchObject({ requestKind: "spend_limit", monthlyLimitMinor: 90_000 });
  });
  it("shows up in the view as an owner-only decision with a web URL", () => {
    const v = buildWorkspaceView(inputs({ authRequests: derivePendingRequests([row("r1", AUTH_REQUEST_KIND, 0, { requestKind: "resume" })], now) }));
    expect(v.pending.find((p) => p.type === "authorization_request")).toMatchObject({ id: "r1", needs: "owner", self_service_url: expect.stringContaining("/ads/team?decision=r1") });
  });
});

describe("previewAction", () => {
  const view = buildWorkspaceView(inputs());
  const ctx = (over: Partial<PreviewContext> = {}): PreviewContext => ({ workspaceId: "ws1", entitlement: "team", authority: view.authority, metaConnected: true, spendMonthMinor: 12_000, currency: "USD", inquiryRepliesPaused: false, hasReplyPolicy: false, ...over });
  const run = (input: Parameters<typeof previewAction>[0], c = ctx()) => { const r = previewAction(input, c); if (!r.ok) throw new Error(r.error); return r.envelope; };

  it("pause is a draft that needs no approval, is reversible by the owner, and has no side effects", () => {
    const e = run({ kind: "pause_ads" });
    expect(e).toMatchObject({ status: "draft", requiredApprovals: [], reversible: true, undoRef: "owner_resume_on_web", sideEffects: false });
    expect(e.cost.spendMinor).toBe(0);
  });
  it("raising the limit requires the owner and shows before/after cost", () => {
    const e = run({ kind: "set_monthly_limit", monthly_limit: 900 });
    expect(e.status).toBe("blocked");
    expect(e.requiredApprovals[0]).toMatchObject({ by: "owner", how: "web_authorization" });
    expect(e.blockers.some((b) => b.blocker_type === "approval")).toBe(true);
    expect(e.cost).toMatchObject({ spendMinor: 90_000, period: "month" });
    expect(e.impact).toMatchObject({ before: "$600", after: "$900" });
  });
  it("resume and sending replies can't be done by an assistant", () => {
    expect(run({ kind: "resume" }).status).toBe("blocked");
    const send = run({ kind: "send_inquiry_reply" });
    expect(send).toMatchObject({ status: "blocked", reversible: false });
    expect(send.requiredApprovals[0]?.how).toBe("web_approval");
  });
  it("plan and connection blockers", () => {
    expect(run({ kind: "set_monthly_limit", monthly_limit: 500 }, ctx({ entitlement: "paid" })).blockers.map((b) => b.blocker_type)).toContain("plan");
    expect(run({ kind: "authorize_spend", monthly_limit: 500 }, ctx({ metaConnected: false })).blockers.map((b) => b.blocker_type)).toContain("connection");
    expect(run({ kind: "pause_all" }, ctx({ entitlement: "none", authority: { ...view.authority, ads: null } })).blockers[0]).toMatchObject({ blocker_type: "plan" });
  });
  it("validates input", () => {
    expect(previewAction({ kind: "set_monthly_limit", monthly_limit: 5 }, ctx())).toMatchObject({ ok: false });
    expect(previewAction({ kind: "set_autopilot_focus" }, ctx())).toMatchObject({ ok: false });
  });
});

describe("blockers", () => {
  it("maps existing AdsHttpError codes to a type and a self-service URL", () => {
    expect(blockerFor("needs_plan", "m")).toMatchObject({ blocker_type: "plan" });
    expect(blockerFor("meta_not_connected", "m")).toMatchObject({ blocker_type: "connection", self_service_url: "https://www.komendly.com/ads/team" });
    expect(blockerFor("api_key_refused", "m")).toMatchObject({ blocker_type: "permission" });
    expect(blockerFor("owner_only", "m")).toMatchObject({ blocker_type: "permission" });
    expect(blockerFor("not_hired", "m")).toMatchObject({ blocker_type: "approval" });
    expect(blockerFor("some_random_code", "m")).toBeNull();
    expect(planBlocker("x").blocker_type).toBe("plan");
  });
});
