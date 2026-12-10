// Assembles ONE growth workspace view from what the app already loads (loadTeamStatus, loadGrowthView, Autopilot, pending
// authorization requests). Pure: no Prisma/Next. Every field is copied by name (allow-list), so a lead's name, email, phone or
// message can't reach the output by accident; redact.ts is the second layer. Also: the action-envelope preview and the
// pending authorization-request derivation.
import { MAX_MONTHLY_LIMIT_MINOR, MIN_MONTHLY_LIMIT_MINOR, formatMoney } from "@/lib/ads/team/contracts";
import type { TeamStatus } from "@/lib/ads/team/rules";
import type { GrowthView } from "@/lib/owner-growth/server";
import { SELF_SERVICE, blockerFor, planBlocker } from "./blockers";
import { safeLabel } from "./redact";
import type {
  ActionApproval, ActionEnvelope, ActionKind, ActionTarget, ActivityItem, AuthorityView, Blocker, ConnectionHealth, Entitlement, EvidenceClass,
  Metric, ObjectiveView, PauseView, PendingItem, PreviewInput, SpendView, UpcomingItem, WorkspaceView,
} from "./contracts";

export const AUTH_REQUEST_KIND = "authorization_requested";
export const AUTH_RESOLVED_KIND = "authorization_resolved";
/** An unanswered request stops counting as pending after this long. */
export const AUTH_REQUEST_TTL_DAYS = 14;
export const MAX_OPEN_AUTH_REQUESTS = 5;
export const AUTH_REQUEST_KINDS = ["spend_limit", "resume", "send_policy", "other"] as const;
export type AuthRequestKind = (typeof AUTH_REQUEST_KINDS)[number];

const DAY = 86_400_000;

// ---------- entitlement ----------
export function entitlementOf(o: { hasTeam: boolean; paid: boolean }): Entitlement {
  return o.hasTeam ? "team" : o.paid ? "paid" : "none";
}

// ---------- pending authorization requests (stored as MarketingAction rows: no new table) ----------
export interface ActionRow { id: string; kind: string; role: string; summary: string; outcome: string; evidence: unknown; createdAt: Date }

export interface AuthRequest { id: string; at: Date; requestKind: AuthRequestKind; monthlyLimitMinor: number | null; summary: string; client: string | null }

/** Requests with no later "resolved" row (owner acted or dismissed), newest first, not older than the TTL. */
export function derivePendingRequests(rows: ActionRow[], now: Date): AuthRequest[] {
  const resolved = new Set(rows.filter((r) => r.kind === AUTH_RESOLVED_KIND).map((r) => String((r.evidence as { decisionId?: unknown } | null)?.decisionId ?? "")));
  return rows
    .filter((r) => r.kind === AUTH_REQUEST_KIND && !resolved.has(r.id) && now.getTime() - r.createdAt.getTime() <= AUTH_REQUEST_TTL_DAYS * DAY)
    .map((r) => {
      const e = (r.evidence ?? {}) as { requestKind?: string; monthlyLimitMinor?: number; client?: string | null };
      const requestKind = (AUTH_REQUEST_KINDS as readonly string[]).includes(e.requestKind ?? "") ? (e.requestKind as AuthRequestKind) : "other";
      return { id: r.id, at: r.createdAt, requestKind, monthlyLimitMinor: typeof e.monthlyLimitMinor === "number" ? e.monthlyLimitMinor : null, summary: r.summary, client: e.client ?? null };
    })
    .sort((a, b) => b.at.getTime() - a.at.getTime());
}

/** The sentence the owner sees in their activity feed for a request. The assistant's own words are clipped and masked. */
export function authRequestSummary(o: { requestKind: AuthRequestKind; monthlyLimitMinor: number | null; currency: string; client: string | null; reason: string | null }): string {
  const who = o.client ? `Your AI assistant (${o.client.slice(0, 40)})` : "Your AI assistant";
  const what =
    o.requestKind === "spend_limit" ? `${o.monthlyLimitMinor ? `a ${formatMoney(o.monthlyLimitMinor, o.currency)} monthly ad spend limit` : "ad spend authorization"}`
    : o.requestKind === "resume" ? "turning your ads back on"
    : o.requestKind === "send_policy" ? "permission to send inquiry replies automatically"
    : "a change that needs your approval";
  const why = o.reason ? ` Reason given: "${safeLabel("other", o.reason).slice(0, 200)}"` : "";
  return `${who} asked you to approve ${what}. Nothing changes until you do it yourself on the Team page.${why}`;
}

// ---------- inputs ----------
type GrowthSlice = Pick<GrowthView, "paused" | "businessName" | "brief" | "policy" | "onboarding" | "results" | "proof" | "connections"> & {
  needsApproval: Array<Pick<GrowthView["needsApproval"][number], "id" | "state" | "mode" | "createdAt" | "reasons"> & { opportunity: { stage: string } | null }>;
};
export interface WorkspaceInputs {
  now: Date;
  workspace: { id: string };
  plan: { hasTeam: boolean; paid: boolean };
  /** Leads are deliberately not part of the input type (loadTeamStatus returns them; the builder never takes them). */
  team: Pick<TeamStatus, "hired" | "businessName" | "meta" | "mandate" | "numbers" | "feed" | "statusLine">;
  growth: GrowthSlice;
  autopilot: { enabled: boolean; focus: string | null; nextDrop: string } | null;
  authRequests: AuthRequest[];
  siteUrl?: string | null;
  /** Names/emails/phones already loaded elsewhere in the request: masked wherever they appear in free text. */
  knownPii?: readonly string[];
  /** Rewrites a komendly.com URL for the caller (UTM tagging). */
  link?: (url: string) => string;
}

const m = (key: string, label: string, value: number | null, unit: Metric["unit"], evidence: EvidenceClass, extra: Partial<Metric> = {}): Metric => ({ key, label, value, unit, evidence, ...extra });
const certaintyClass = (c: string, measured: EvidenceClass): EvidenceClass => (c === "measured" ? measured : c === "estimated" ? "estimated" : "unknown");

function connectionsOf(i: WorkspaceInputs): ConnectionHealth[] {
  const out: ConnectionHealth[] = [];
  const meta = i.team.meta;
  const rd = meta.readiness;
  const metaState: ConnectionHealth["state"] = !meta.connected ? "not_connected" : meta.access !== "ok" || (rd && !rd.ok) || i.team.mandate?.state === "needs_reconnect" || (meta.accounts && "error" in meta.accounts) ? "needs_attention" : "connected";
  out.push({
    provider: "meta", label: "Meta (Facebook + Instagram ads)", state: metaState, gives: "Lets Ozzy run and measure the delegated ad campaign.",
    detail: !meta.connected ? "Not connected." : metaState === "connected" ? `Connected${meta.adAccountName ? ` to ad account "${meta.adAccountName}"` : ""}.`
      : i.team.mandate?.state === "needs_reconnect" ? (i.team.mandate.stateReason ?? "Needs reconnecting.")
      : meta.accounts && "error" in meta.accounts ? meta.accounts.error : (rd && !rd.ok ? (rd.issues[0]?.text ?? "The ad account isn't ready to run ads.") : "Needs attention."),
  });
  const labels: Record<string, string> = { web_form: "Website inquiry form", meta_lead: "Facebook/Instagram lead ads", jobber: "Jobber", stripe: "Stripe (verified payments)", calcom: "Cal.com (bookings)", quickbooks: "QuickBooks (payments)" };
  for (const c of i.growth.proof.channels) {
    if (c.key === "meta_lead") continue; // part of the Meta connection above
    out.push({ provider: c.key, label: labels[c.key] ?? c.label, state: c.state === "connected" ? "connected" : c.state === "not_connected" ? "not_connected" : "needs_attention", detail: c.note, gives: c.gives });
  }
  return out;
}

function objectiveOf(i: WorkspaceInputs): ObjectiveView {
  const b = i.growth.brief;
  const focus = i.autopilot?.focus ?? null;
  const offer = b.offer ?? b.services[0] ?? null;
  const statement = b.successDefinition && offer ? `Win: ${b.successDefinition.replace(/_/g, " ")} for ${offer}` : (b.successDefinition ? `Win: ${b.successDefinition.replace(/_/g, " ")}` : (focus ?? null));
  return { statement, source: b.successDefinition ? "brief" : focus ? "autopilot_focus" : "none", businessType: b.businessType ?? null, reach: b.reach ?? null, successDefinition: b.successDefinition ?? null, autopilotFocus: focus, derived: true };
}

function authorityOf(i: WorkspaceInputs): AuthorityView {
  const mt = i.team.mandate;
  const p = i.growth.policy;
  return {
    ads: mt && { status: mt.status, state: mt.state, stateReason: mt.stateReason, monthlyLimitMinor: mt.monthlyLimitMinor, currency: mt.currency, zipCount: mt.zips.length, authorizedAt: mt.authorizedAt, termsVersion: mt.termsVersion, launchedAt: mt.launchedAt },
    inquiryReplies: p && { autoSend: true, version: p.version, expiresAt: p.expiresAt, maxSendsPerDay: p.maxSendsPerDay, zipCount: p.zips.length },
    agentCanPause: true,
    agentCanGrant: false,
    note: "Only the signed-in owner can grant or raise spend, turn ads back on, approve replies or change policy. An assistant can read, pause and ask the owner to approve.",
  };
}

function resultsOf(i: WorkspaceInputs) {
  const r = i.growth.results;
  const s = i.growth.proof.summary;
  const n = i.team.numbers;
  const cur = s.currency;
  const metrics: Metric[] = [
    m("inquiries", "Inquiries received (30 days)", r.inquiries, "count", "system_recorded"),
    m("test_inquiries", "Practice/test inquiries", r.testInquiries, "count", "test", { note: "Never counted as results." }),
    m("replied", "Inquiries Ozzy replied to", r.replied, "count", "system_recorded"),
    m("handed_off", "Handed to the owner", r.handedOff, "count", "system_recorded"),
    m("median_first_response_min", "Median first response", r.medianFirstResponseMin, "minutes", r.medianFirstResponseMin === null ? "unknown" : "system_recorded"),
    m("verified_outcomes", "Outcomes backed by a provider payment", s.verified.outcomes, "count", "verified"),
    m("verified_cash", "Cash collected (provider payments, net of refunds)", s.verified.cashMinor, "minor", "verified", { currency: cur }),
    m("owner_won", "Wins the owner entered", r.ownerEntered.won, "count", "owner_entered", { note: "Entered by the owner; not verified." }),
    m("owner_lost", "Losses the owner entered", r.ownerEntered.lost, "count", "owner_entered"),
    m("owner_value", "Value of owner-entered wins", r.ownerEntered.valueMinor, "minor", "owner_entered", { currency: cur, note: "Owner-entered, not verified." }),
    m("owner_bank_record", "Owner-entered wins backed by a bank record", r.ownerBankRecord.won, "count", "owner_entered", { note: "Still owner-entered, not verified." }),
  ];
  if (n) {
    metrics.push(
      m("ads_leads_reported", "Leads Meta reports (this month)", n.metaLeads.value, "count", certaintyClass(n.metaLeads.certainty, "platform_reported"), { note: n.metaLeads.note }),
      m("ads_leads_received", "Ad leads Komendly received (this month)", n.leadsReceived.value, "count", certaintyClass(n.leadsReceived.certainty, "system_recorded"), { note: n.leadsReceived.note }),
      m("ads_cost_per_lead", "Ad cost per lead (this month)", n.costPerLead.value, "minor", n.costPerLead.certainty === "measured" ? "estimated" : certaintyClass(n.costPerLead.certainty, "estimated"), { currency: i.team.meta.currency, note: n.costPerLead.note }),
    );
  }
  return { windowDays: r.windowDays, metrics, pipeline: { ...r.pipeline } };
}

function spendOf(i: WorkspaceInputs): SpendView {
  const n = i.team.numbers;
  const limit = i.team.mandate?.monthlyLimitMinor ?? null;
  const currency = i.team.mandate?.currency ?? i.team.meta.currency;
  const spent = n ? m("ads_spend_month", "Ad spend this month", n.spend.value, "minor", certaintyClass(n.spend.certainty, "platform_reported"), { currency, note: n.spend.note }) : m("ads_spend_month", "Ad spend this month", null, "minor", "unknown", { currency, note: "No ads running yet." });
  const projected = n ? m("ads_spend_projected", "Projected month-end spend", n.projected.value, "minor", certaintyClass(n.projected.certainty, "estimated"), { currency, note: n.projected.note }) : m("ads_spend_projected", "Projected month-end spend", null, "minor", "unknown", { currency });
  return { month: n?.month ?? null, currency, monthlyLimitMinor: limit, spent, projected, remainingMinor: limit !== null && spent.value !== null ? Math.max(0, limit - spent.value) : null };
}

function pauseOf(i: WorkspaceInputs): PauseView {
  const mt = i.team.mandate;
  const adsPaused = !!mt && (mt.status !== "active" || mt.state === "paused" || mt.state === "stopped");
  return {
    paused: i.growth.paused || adsPaused,
    ads: mt && { paused: adsPaused, state: mt.state, reason: mt.stateReason },
    inquiryReplies: { paused: i.growth.paused },
    resumeBy: "owner_on_web",
  };
}

export function activityOf(feed: TeamStatus["feed"], known: readonly string[] = [], limit = 50): ActivityItem[] {
  return feed.slice(0, limit).map((f) => ({ id: f.id, at: f.at, role: f.role, kind: f.kind, label: safeLabel(f.kind, f.summary, known), outcome: f.outcome, byOwner: f.byOwner }));
}

function pendingOf(i: WorkspaceInputs, link: (u: string) => string, known: readonly string[]): PendingItem[] {
  const replies: PendingItem[] = i.growth.needsApproval.map((a) => ({
    id: a.id, type: "reply_approval", state: a.state, at: a.createdAt, mode: a.mode, reasons: a.reasons.map((r) => scrubReason(r, known)), stage: a.opportunity?.stage ?? null,
    summary: a.state === "unconfirmed" ? "A reply went out but delivery isn't confirmed yet." : "A reply draft is waiting for the owner's approval.", needs: "owner", self_service_url: link(SELF_SERVICE.growth),
  }));
  const reqs: PendingItem[] = i.authRequests.map((r) => ({
    id: r.id, type: "authorization_request", state: "pending", at: r.at.toISOString(), summary: safeLabel("other", r.summary, known), needs: "owner", self_service_url: link(`${SELF_SERVICE.team}?decision=${encodeURIComponent(r.id)}`), requested_by: r.client,
  }));
  return [...reqs, ...replies];
}
const scrubReason = (r: string, known: readonly string[]) => safeLabel("other", r, known);

function upcomingOf(i: WorkspaceInputs): UpcomingItem[] {
  const out: UpcomingItem[] = [];
  const mt = i.team.mandate;
  if (i.autopilot?.enabled) out.push({ source: "autopilot", label: i.autopilot.nextDrop });
  if (mt && mt.status === "active" && mt.state !== "stopped") out.push({ source: "ads", label: "Daily check of ad results; the team keeps spend under the owner's monthly limit." });
  const waiting = i.growth.needsApproval.length;
  if (waiting) out.push({ source: "approvals", label: `${waiting} reply draft${waiting === 1 ? "" : "s"} waiting for the owner; nothing sends until approved.` });
  if (!i.growth.paused && i.growth.policy) out.push({ source: "inquiry_replies", label: "New inquiries get a reply within the owner's rules." });
  return out;
}

function blockersOf(i: WorkspaceInputs, link: (u: string) => string, ent: Entitlement): Blocker[] {
  const out: Blocker[] = [];
  const add = (code: string, message: string) => { const b = blockerFor(code, message, link); if (b) out.push(b); };
  if (ent === "none") out.push(planBlocker("Ozzy's growth tools need an active Growth Autopilot, Agency or other paid plan.", link));
  else if (ent === "paid" && !i.plan.hasTeam) out.push(planBlocker("Running ads for you needs Growth Autopilot or Agency.", link));
  if (i.plan.hasTeam && !i.team.meta.connected) add("meta_not_connected", "Connect your Meta ad account so Ozzy can run and measure ads.");
  if (i.team.mandate?.state === "needs_reconnect") add("needs_reconnect", i.team.mandate.stateReason ?? "Meta needs reconnecting.");
  if (i.plan.hasTeam && !i.team.mandate) add("not_hired", "The owner hasn't authorized a monthly ad budget yet.");
  if (!i.growth.onboarding.briefConfirmed) add("needs_approval", "The owner hasn't confirmed the business brief yet.");
  return out;
}

export function buildWorkspaceView(i: WorkspaceInputs): WorkspaceView {
  const link = i.link ?? ((u: string) => u);
  const known = i.knownPii ?? [];
  const ent = entitlementOf(i.plan);
  const b = i.growth.brief;
  return {
    workspaceId: i.workspace.id,
    generatedAt: i.now.toISOString(),
    business: {
      businessName: i.growth.businessName || i.team.businessName,
      siteUrl: i.siteUrl ?? null,
      brief: {
        confirmed: i.growth.onboarding.briefConfirmed, services: b.services.slice(0, 20), offer: b.offer ?? null, buyer: b.buyer ?? null, serviceArea: b.serviceArea ?? null, serviceZips: b.serviceZips.length,
        hours: b.hours ?? null, responsePromise: b.responsePromise ?? null, bookingUrl: b.bookingUrl ?? null, capacityPerWeek: b.capacityPerWeek ?? null, handoffTopics: b.handoffTopics.slice(0, 20), facts: b.facts.length, gaps: i.growth.onboarding.gaps,
      },
    },
    plan: { entitlement: ent, hasTeam: i.plan.hasTeam, paid: i.plan.paid },
    connections: connectionsOf(i),
    objective: objectiveOf(i),
    authority: authorityOf(i),
    results: resultsOf(i),
    spend: spendOf(i),
    pause: pauseOf(i),
    activity: activityOf(i.team.feed, known),
    pending: pendingOf(i, link, known),
    upcoming: upcomingOf(i),
    blockers: blockersOf(i, link, ent),
  };
}

// ---------- action preview (no side effects) ----------
export interface PreviewContext {
  workspaceId: string;
  entitlement: Entitlement;
  authority: AuthorityView;
  metaConnected: boolean;
  spendMonthMinor: number | null;
  currency: string;
  inquiryRepliesPaused: boolean;
  hasReplyPolicy: boolean;
  link?: (url: string) => string;
}
export type PreviewResult = { ok: true; envelope: ActionEnvelope } | { ok: false; error: string };

const needsOwner = (how: ActionApproval["how"], reason: string, url: string): ActionApproval => ({ by: "owner", how, reason, url });
const TARGETS: Record<ActionKind, ActionTarget> = {
  pause_ads: "meta_ads", pause_inquiry_replies: "inquiry_replies", pause_all: "workspace", resume: "workspace", set_monthly_limit: "meta_ads", authorize_spend: "meta_ads",
  launch_meta_campaign: "meta_ads", set_autopilot_focus: "autopilot", create_ad_pack: "creative", create_video: "creative", send_inquiry_reply: "inquiry_replies",
};

/** Draft + validate a proposed change: scope, cost, impact, required approvals, blockers. Runs nothing. */
export function previewAction(input: PreviewInput, c: PreviewContext): PreviewResult {
  const link = c.link ?? ((u: string) => u);
  const blockers: Blocker[] = [];
  const approvals: ActionApproval[] = [];
  const team = link(SELF_SERVICE.team);
  const growth = link(SELF_SERVICE.growth);
  const ads = c.authority.ads;
  const base = { kind: input.kind, scope: { workspaceId: c.workspaceId, target: TARGETS[input.kind], description: "", ids: [] as string[] } };
  const cost: ActionEnvelope["cost"] = { currency: c.currency, spendMinor: 0, period: null, credits: null, note: "No ad spend." };
  let impact: ActionEnvelope["impact"] = { summary: "", evidence: "system_recorded" };
  let reversible = true;
  let undoRef: string | null = null;
  const needPlan = (need: "team" | "paid", msg: string) => {
    const ok = need === "team" ? c.entitlement === "team" : c.entitlement !== "none";
    if (!ok) blockers.push(planBlocker(msg, link));
  };

  switch (input.kind) {
    case "pause_ads":
    case "pause_all":
    case "pause_inquiry_replies": {
      base.scope.description = input.kind === "pause_ads" ? "Pause the Meta ad campaign." : input.kind === "pause_inquiry_replies" ? "Pause automatic inquiry replies." : "Pause everything Ozzy does for this business.";
      const nothing = input.kind === "pause_ads" ? !ads || ads.status !== "active" : input.kind === "pause_inquiry_replies" ? c.inquiryRepliesPaused : (!ads || ads.status !== "active") && c.inquiryRepliesPaused;
      if (c.entitlement === "none" && !(ads && ads.status === "active")) needPlan("paid", "There's nothing running on this plan to pause.");
      impact = { summary: nothing ? "Already paused; nothing would change." : "Spending and sending stop right away; queued items wait.", evidence: "system_recorded" };
      cost.note = "Stops spend; no cost.";
      undoRef = "owner_resume_on_web";
      break;
    }
    case "resume": {
      base.scope.description = "Turn ads or replies back on.";
      approvals.push(needsOwner("web_authorization", "Turning spend back on is an authorization only the signed-in owner can give.", team));
      impact = { summary: "Spending would restart under the owner's existing monthly limit.", evidence: "system_recorded" };
      cost.spendMinor = ads?.monthlyLimitMinor ?? null; cost.period = "month"; cost.note = "Up to the owner's monthly limit.";
      undoRef = "growth_pause";
      break;
    }
    case "set_monthly_limit":
    case "authorize_spend":
    case "launch_meta_campaign": {
      base.scope.description = input.kind === "set_monthly_limit" ? "Change the monthly ad spend limit." : input.kind === "authorize_spend" ? "Authorize Ozzy's team to spend on Meta ads." : "Launch a Meta campaign.";
      needPlan("team", "Running ads for you needs Growth Autopilot or Agency.");
      if (!c.metaConnected) { const b = blockerFor("meta_not_connected", "Connect a Meta ad account first.", link); if (b) blockers.push(b); }
      if (input.kind === "set_monthly_limit" && !ads) { const b = blockerFor("not_hired", "No spend has been authorized yet; the owner authorizes a first budget.", link); if (b) blockers.push(b); }
      let minor: number | null = ads?.monthlyLimitMinor ?? null;
      if (input.monthly_limit !== undefined) {
        minor = Math.round(input.monthly_limit * 100);
        if (minor < MIN_MONTHLY_LIMIT_MINOR || minor > MAX_MONTHLY_LIMIT_MINOR) return { ok: false, error: `Monthly limit must be between ${formatMoney(MIN_MONTHLY_LIMIT_MINOR)} and ${formatMoney(MAX_MONTHLY_LIMIT_MINOR)}.` };
      } else if (input.kind !== "launch_meta_campaign" && minor === null) {
        return { ok: false, error: "Give monthly_limit (dollars a month) to preview a spend authorization." };
      }
      approvals.push(needsOwner("web_authorization", "Spend authority is granted only by the owner, who reads and ticks the authorization on komendly.com.", team));
      cost.spendMinor = minor; cost.period = "month"; cost.note = "Hard-limited by the owner's authorization; Meta reporting can lag, so treat the limit as a cap Ozzy enforces, not a refund guarantee.";
      impact = {
        summary: ads && minor !== null && minor !== ads.monthlyLimitMinor ? `Monthly limit would go from ${formatMoney(ads.monthlyLimitMinor, ads.currency)} to ${formatMoney(minor, ads.currency)}.` : "Ozzy would manage a delegated Meta campaign within the owner's limit.",
        evidence: "estimated",
        ...(ads ? { before: formatMoney(ads.monthlyLimitMinor, ads.currency) } : {}),
        ...(minor !== null ? { after: formatMoney(minor, c.currency) } : {}),
      };
      if (input.kind === "launch_meta_campaign") {
        base.scope.description = "Launch a Meta campaign (supported only inside an existing owner authorization).";
        if (!ads || ads.status !== "active") { const b = blockerFor("needs_authorization", "No active spend authorization. The owner must authorize a monthly limit first.", link); if (b) blockers.push(b); }
      }
      undoRef = "growth_pause";
      break;
    }
    case "set_autopilot_focus": {
      base.scope.description = "Change the one-sentence focus for weekly ads and video.";
      needPlan("paid", "Autopilot needs a paid plan.");
      if (!input.focus) return { ok: false, error: "Give a focus sentence (max 300 characters)." };
      impact = { summary: `Weekly drops would aim at: "${input.focus}"`, evidence: "estimated", after: input.focus };
      cost.note = "Uses plan credits for the weekly drop; no ad spend.";
      undoRef = "autopilot_set";
      break;
    }
    case "create_ad_pack":
    case "create_video": {
      base.scope.description = input.kind === "create_ad_pack" ? "Make an Ad Pack from the business website." : "Make a short video with Ozzy.";
      impact = { summary: "Creates drafts you can review; nothing is published or sent.", evidence: "system_recorded" };
      cost.credits = null; cost.note = "Uses plan credits or the free allowance (see get_account); no ad spend.";
      undoRef = null; reversible = true;
      break;
    }
    case "send_inquiry_reply": {
      base.scope.description = "Send a reply to an inquiry.";
      needPlan("paid", "Inquiry replies need a paid plan.");
      if (c.inquiryRepliesPaused) { const b = blockerFor("needs_authorization", "Inquiry replies are paused; the owner resumes them on the web.", link); if (b) blockers.push(b); }
      if (!c.hasReplyPolicy) approvals.push(needsOwner("web_approval", "Without a standing policy every reply waits for the owner's approval.", growth));
      else approvals.push(needsOwner("web_approval", "Replies outside the owner's rules wait for approval.", growth));
      impact = { summary: "A message would reach the owner's customer. An assistant can't send one; drafts wait for the owner.", evidence: "system_recorded" };
      cost.note = "No ad spend.";
      reversible = false; undoRef = null;
      break;
    }
  }
  const approvalBlockers: Blocker[] = approvals.map((a) => ({ blocker_type: "approval", code: input.kind === "send_inquiry_reply" ? "needs_approval" : "needs_authorization", message: a.reason, self_service_url: a.url }));
  const all = [...blockers, ...approvalBlockers];
  return {
    ok: true,
    envelope: { ...base, cost, impact, requiredApprovals: approvals, reversible, undoRef, status: all.length ? "blocked" : "draft", blockers: all, sideEffects: false },
  };
}
