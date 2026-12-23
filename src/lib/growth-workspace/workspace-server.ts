// Prisma/Next glue for the growth workspace: assemble the view from the existing loaders, pause, and owner-authorization requests.
// Model-facing output is always redacted here (redact.ts); nothing in this file can approve or grant anything.
import { prisma } from "@/lib/prisma";
import { hasTeam } from "@/lib/ads/billing-config";
import { isPaidWorkspace } from "@/lib/ads/billing-gates";
import { loadAutopilot } from "@/lib/ads/autopilot-server";
import { AdsHttpError } from "@/lib/ads/workspace";
import { changeTeam, loadTeamStatus, type TeamAccess } from "@/lib/ads/team/server";
import { formatMoney } from "@/lib/ads/team/contracts";
import { parseBrief } from "@/lib/owner-growth/contracts";
import { loadGrowthView, setPaused, type GrowthView } from "@/lib/owner-growth/server";
import { SELF_SERVICE } from "./blockers";
import type { Entitlement, PreviewInput, WorkspaceView } from "./contracts";
import { redactForModel } from "./redact";
import { AUTH_REQUEST_KIND, MAX_OPEN_AUTH_REQUESTS, authRequestSummary, buildWorkspaceView, entitlementOf, previewAction, type AuthRequestKind } from "./workspace";
import { pendingAuthRequests } from "./decisions-server";

const db = prisma;

export function entitlementFor(a: TeamAccess): Entitlement {
  return entitlementOf({ hasTeam: hasTeam(a.workspace), paid: isPaidWorkspace(a.workspace) });
}

/** Prisma "table does not exist" (P2021) / "column does not exist" (P2022): a service whose schema isn't in this database yet. */
export const isMissingSchema = (e: unknown) => typeof e === "object" && e !== null && ["P2021", "P2022"].includes((e as { code?: string }).code ?? "");

/**
 * The owner-growth service (inquiry replies, results) has its own tables. If they aren't in this database yet, the workspace
 * still answers with the ads side and says so, instead of failing every call. Any other error is a real failure and is rethrown.
 */
function ownerGrowthUnavailable(e: unknown): GrowthView {
  if (!isMissingSchema(e)) throw e;
  console.error("[growth-workspace] owner-growth tables unavailable", (e as Error).message?.slice(0, 120));
  return {
    paused: false, businessName: "", brief: parseBrief({}), policy: null, needsApproval: [], handled: [], notifyEmail: null,
    onboarding: { briefConfirmed: false, gaps: [], siteUrl: null },
    results: { windowDays: 30, inquiries: 0, testInquiries: 0, replied: 0, handedOff: 0, medianFirstResponseMin: null, verified: { won: 0, valueMinor: 0 }, ownerEntered: { won: 0, lost: 0, valueMinor: 0 }, ownerBankRecord: { won: 0, valueMinor: 0 }, pipeline: {}, openOpportunities: [] },
    proof: { channels: [], summary: { currency: "USD", verified: { outcomes: 0, cashMinor: 0, refundedMinor: 0 } } },
    connections: { calcom: null, quickbooks: null },
  } as unknown as GrowthView;
}

/** Plan check at call time (every growth tool): 402 `needs_plan` unless the workspace has the plan this needs. */
export function requireEntitlement(a: TeamAccess, need: "paid" | "team"): Entitlement {
  const e = entitlementFor(a);
  if (e === "none" || (need === "team" && e !== "team")) {
    throw new AdsHttpError(402, "needs_plan", need === "team" ? "Running ads for you needs Growth Autopilot or Agency." : "Ozzy's growth tools need an active Growth Autopilot, Agency or other paid plan.");
  }
  return e;
}

/**
 * The one workspace view, from the same loaders the web pages use (loadTeamStatus, loadGrowthView, Autopilot) plus pending
 * authorization requests. Redacted: counts, ids, stages and outcomes only. Meta is asked live for connection health.
 */
export async function loadWorkspaceView(a: TeamAccess, origin: string, o: { link?: (url: string) => string; now?: Date } = {}): Promise<WorkspaceView> {
  const now = o.now ?? new Date();
  const [team, growth, autopilot, authRequests] = await Promise.all([
    loadTeamStatus(a),
    loadGrowthView(a, origin, now.getTime()).catch((e) => ownerGrowthUnavailable(e)),
    a.workspace.parentWorkspaceId ? null : loadAutopilot(a.workspace, now).catch(() => null), // one weekly drop per plan: the home's
    pendingAuthRequests(a.workspace.id, now),
  ]);
  // A standing reply policy answers any "send_policy" request (the owner set it on the web).
  const openRequests = growth.policy ? authRequests.filter((r) => r.requestKind !== "send_policy") : authRequests;
  // Everything personal already loaded for this request: masked even if it shows up inside some free-text summary.
  const known = new Set<string>();
  for (const l of team.leads) for (const v of [l.name, l.email, l.phone]) if (v) known.add(v);
  for (const v of [a.user.email, team.ownerEmail, team.mandate?.leadEmail, growth.notifyEmail]) if (v) known.add(v);
  for (const it of [...growth.needsApproval, ...growth.handled]) {
    for (const v of [it.recipient, it.opportunity?.name, it.opportunity?.email, it.opportunity?.phone]) if (v) known.add(v);
  }
  for (const op of growth.results.openOpportunities) for (const v of [op?.name, op?.email, op?.phone]) if (v) known.add(v);
  const knownPii = [...known];
  const view = buildWorkspaceView({
    now, workspace: { id: a.workspace.id }, plan: { hasTeam: hasTeam(a.workspace), paid: isPaidWorkspace(a.workspace) },
    team, growth, authRequests: openRequests, siteUrl: growth.onboarding.siteUrl ?? null, knownPii, link: o.link,
    autopilot: autopilot && { enabled: autopilot.enabled, focus: autopilot.focus, nextDrop: autopilot.nextDrop },
  });
  return redactForModel(view, { known: knownPii });
}

/** Draft + validate a change against the real workspace state. Reads only. */
export async function previewForAccess(a: TeamAccess, input: PreviewInput, origin: string, link?: (u: string) => string) {
  const view = await loadWorkspaceView(a, origin, { link });
  return previewAction(input, {
    workspaceId: a.workspace.id, entitlement: view.plan.entitlement, authority: view.authority, link,
    metaConnected: view.connections.find((c) => c.provider === "meta")?.state !== "not_connected",
    spendMonthMinor: view.spend.spent.value, currency: view.spend.currency,
    inquiryRepliesPaused: view.pause.inquiryReplies.paused, hasReplyPolicy: view.authority.inquiryReplies !== null,
  });
}

// ---------- pause (an assistant may pause; resuming is the owner's, on the web) ----------
export type PauseScope = "all" | "ads" | "inquiry_replies";
export interface PauseResult { adsPaused: boolean | null; inquiryRepliesPaused: boolean; changed: string[] }

export async function pauseGrowth(a: TeamAccess, scope: PauseScope, origin: string): Promise<PauseResult> {
  const changed: string[] = [];
  const mandate = await db.marketingMandate.findUnique({ where: { workspaceId: a.workspace.id }, select: { status: true } });
  // Safety first: pausing something that is running is never plan-gated; otherwise the workspace needs a plan to have anything to pause.
  if (!(mandate && mandate.status === "active")) requireEntitlement(a, "paid");
  let adsPaused: boolean | null = mandate ? mandate.status !== "active" : null;
  if ((scope === "all" || scope === "ads") && mandate && mandate.status === "active") {
    await changeTeam(a, { action: "pause" });
    adsPaused = true;
    changed.push("ads");
  }
  let repliesPaused = false;
  try {
    const svc = await db.growthService.findUnique({ where: { workspaceId: a.workspace.id }, select: { status: true } });
    repliesPaused = svc?.status === "paused";
    if (scope === "all" || scope === "inquiry_replies") {
      if (!repliesPaused) {
        await setPaused(a, true, origin);
        changed.push("inquiry_replies");
      }
      repliesPaused = true;
    }
  } catch (e) {
    if (!isMissingSchema(e)) throw e; // no inquiry-reply service in this database: nothing to pause there
  }
  return { adsPaused, inquiryRepliesPaused: repliesPaused, changed };
}

// ---------- owner authorization requests ----------
export interface AuthRequestInput { requestKind: AuthRequestKind; monthlyLimitMinor?: number | null; reason?: string | null }
export interface AuthRequestResult { id: string; created: boolean; summary: string; url: string }

/**
 * An assistant asks the owner to approve something. Writes one row (a MarketingAction, shown in the owner's activity feed) and
 * changes NOTHING else: no mandate, limit, policy or pause is touched. The owner decides on the web with the existing
 * human-only authorization flow; doing so resolves the request (resolveAuthRequests).
 */
export async function requestAuthorization(a: TeamAccess, input: AuthRequestInput, client: string | null, link: (u: string) => string = (u) => u): Promise<AuthRequestResult> {
  if (input.requestKind === "spend_limit" || input.requestKind === "resume") requireEntitlement(a, "team");
  else requireEntitlement(a, "paid");
  const ws = a.workspace.id;
  const currency = (await db.marketingMandate.findUnique({ where: { workspaceId: ws }, select: { currency: true } }))?.currency ?? "USD";
  const open = await pendingAuthRequests(ws);
  const same = open.find((r) => r.requestKind === input.requestKind && (r.monthlyLimitMinor ?? null) === (input.monthlyLimitMinor ?? null));
  const url = (id: string) => link(`${SELF_SERVICE.team}?decision=${encodeURIComponent(id)}`);
  if (same) return { id: same.id, created: false, summary: same.summary, url: url(same.id) };
  if (open.length >= MAX_OPEN_AUTH_REQUESTS) throw new AdsHttpError(429, "too_many_requests", `There are already ${open.length} requests waiting for the owner. Ask them to review those first.`);
  const summary = authRequestSummary({ requestKind: input.requestKind, monthlyLimitMinor: input.monthlyLimitMinor ?? null, currency, client, reason: input.reason ?? null });
  const row = await db.marketingAction.create({
    data: {
      workspaceId: ws, role: "director", kind: AUTH_REQUEST_KIND, summary, outcome: "skipped",
      evidence: { requestKind: input.requestKind, monthlyLimitMinor: input.monthlyLimitMinor ?? null, client, requestedByUserId: a.user.id, limitLabel: input.monthlyLimitMinor ? formatMoney(input.monthlyLimitMinor, currency) : null },
    },
  });
  return { id: row.id, created: true, summary, url: url(row.id) };
}
