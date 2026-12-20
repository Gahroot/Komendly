// Owner consent to let Ozzy's team look after an EXISTING Meta campaign (MarketingDelegation). Next/Prisma glue; the pure rules
// are in ./delegation.ts and the engine does the Meta work (engine/src/jobs/team-delegation.ts).
// Every entry point takes a TeamAccess from requireTeamAccess({ human: true }) in its route: an API key or connected
// assistant can never create, change or read a delegation, and the owner role is checked again here.
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { canSelfManage, hasTeam } from "@/lib/ads/billing-config";
import { loadMetaToken } from "@/lib/ads/meta/connection";
import { graphVersion } from "@/lib/ads/meta/config";
import { GraphClient, listCampaigns, readCampaignInfo, type MetaCampaignSummary } from "@/lib/ads/meta/core/team-graph";
import { AdsHttpError } from "@/lib/ads/workspace";
import { supportsTwoDecimals } from "./contracts";
import {
  candidateEligibility, delegationConsentText, DELEGATION_CONSENT_VERSION, parseDelegationInput, stripAct, validateCeiling,
  type DelegationCandidate, type DelegationView,
} from "./delegation";
import { adAccountNameFromText } from "./rules";
import { businessNameFor, type TeamAccess } from "./server";

type Db = PrismaClient;
export interface DelegationDeps {
  db: Db;
  now: () => Date;
  /** Read-only Meta access for the workspace (network). */
  campaigns: (workspaceId: string, adAccountId: string) => Promise<MetaCampaignSummary[]>;
  campaign: (workspaceId: string, campaignId: string) => Promise<MetaCampaignSummary>;
}

async function graphFor(workspaceId: string): Promise<GraphClient> {
  const token = await loadMetaToken(workspaceId);
  return new GraphClient({ accessToken: token.accessToken, version: graphVersion() });
}
const defaults = (): DelegationDeps => ({
  db: prisma, now: () => new Date(),
  campaigns: async (w, acc) => listCampaigns(await graphFor(w), acc),
  campaign: async (w, id) => readCampaignInfo(await graphFor(w), id),
});

const view = (d: { id: string; metaCampaignId: string; campaignName: string | null; status: string; state: string; stateReason: string | null; dailyBudgetCeilingMinor: number; keepRunningOnCancel: boolean; consentedAt: Date; revokedAt: Date | null }): DelegationView => ({
  id: d.id, metaCampaignId: d.metaCampaignId, campaignName: d.campaignName, status: d.status, state: d.state, stateReason: d.stateReason,
  dailyBudgetCeilingMinor: d.dailyBudgetCeilingMinor, keepRunningOnCancel: d.keepRunningOnCancel, consentedAt: d.consentedAt.toISOString(), revokedAt: d.revokedAt?.toISOString() ?? null,
});

function ownerOnly(a: TeamAccess): void {
  if (a.role !== "owner") throw new AdsHttpError(403, "owner_only", "Only the account owner can hand a campaign to the team.");
}

async function activeMandate(db: Db, a: TeamAccess, selfService = false) {
  const m = await db.marketingMandate.findUnique({ where: { workspaceId: a.workspace.id } });
  if (!m) throw new AdsHttpError(404, "not_hired", "Hire the team first, then you can hand it an existing campaign.");
  if (m.status !== "active") throw new AdsHttpError(409, "not_active", "Your team is paused or stopped. Turn it back on before delegating a campaign.");
  if (!hasTeam(a.workspace) && !(selfService && canSelfManage(a.workspace))) throw new AdsHttpError(402, "needs_plan", "Delegating a campaign needs an active Growth Autopilot plan.");
  return m;
}

/** GET: current delegations (not yet revoked, plus the last few ended ones) and the campaigns the owner could still delegate. */
export async function loadDelegations(a: TeamAccess, d: Partial<DelegationDeps> = {}): Promise<{ delegations: DelegationView[]; candidates: DelegationCandidate[] | null; candidatesError?: string; currency: string; maxDailyCeilingMinor: number }> {
  const deps = { ...defaults(), ...d };
  const [m, rows] = await Promise.all([
    deps.db.marketingMandate.findUnique({ where: { workspaceId: a.workspace.id } }),
    deps.db.marketingDelegation.findMany({ where: { workspaceId: a.workspace.id }, orderBy: { consentedAt: "desc" }, take: 30 }),
  ]);
  const delegations = rows.map(view);
  const base = { delegations, currency: m?.currency ?? "USD", maxDailyCeilingMinor: m ? Math.floor((m.monthlyLimitMinor * 0.95) / 30.4) : 0 };
  if (!m || a.role !== "owner" || m.status !== "active") return { ...base, candidates: null };
  try {
    const live = new Set(rows.filter((r) => r.status !== "revoked").map((r) => r.metaCampaignId));
    const list = await deps.campaigns(a.workspace.id, m.adAccountId);
    return {
      ...base,
      candidates: list.map((c) => {
        const e = candidateEligibility({ status: c.status, dailyBudgetMinor: c.dailyBudgetMinor, lifetimeBudgetMinor: c.lifetimeBudgetMinor, managedByKomendly: c.id === m.campaignId, delegated: live.has(c.id) });
        return { id: c.id, name: c.name, status: c.effectiveStatus, objective: c.objective, dailyBudgetMinor: c.dailyBudgetMinor, eligible: e.eligible, reason: e.reason };
      }),
    };
  } catch (e) {
    return { ...base, candidates: null, candidatesError: e instanceof AdsHttpError ? e.message : "We couldn't read your campaigns from Meta just now. Try again in a minute." };
  }
}

/**
 * POST: the owner consents. Human-only (route) + owner-only (here). The consent text is built here and stored verbatim.
 * `captain` is set ONLY by Captain's approve path (src/lib/captain/server.ts): the owner clicked Captain's exact consent text,
 * which is stored instead, and an Ad Department owner qualifies (self-service).
 */
export async function createDelegation(a: TeamAccess, body: unknown, d: Partial<DelegationDeps> = {}, captain: { consentText: string } | null = null): Promise<DelegationView> {
  const deps = { ...defaults(), ...d };
  const { db } = deps;
  ownerOnly(a);
  const m = await activeMandate(db, a, !!captain);
  const parsed = parseDelegationInput(body);
  if (!parsed.ok) throw new AdsHttpError(400, "invalid", parsed.error);
  const v = parsed.value;
  if (!supportsTwoDecimals(m.currency)) throw new AdsHttpError(409, "currency_unsupported", `Your ad account is billed in ${m.currency}, which the team can't budget safely yet.`);
  const tooHigh = validateCeiling(v.dailyBudgetCeilingMinor, m.monthlyLimitMinor, m.currency);
  if (tooHigh) throw new AdsHttpError(400, "ceiling_too_high", tooHigh);

  const businessNamePromise = businessNameFor(db, a.workspace);
  void businessNamePromise.catch(() => undefined);
  let camp: MetaCampaignSummary;
  try {
    camp = await deps.campaign(a.workspace.id, v.metaCampaignId);
  } catch (e) {
    if (e instanceof AdsHttpError) throw e;
    throw new AdsHttpError(502, "meta_unreachable", "We couldn't read that campaign from Meta. Check it still exists and try again.");
  }
  if (!camp.accountId || stripAct(camp.accountId) !== stripAct(m.adAccountId)) throw new AdsHttpError(409, "wrong_account", "That campaign isn't in the ad account you authorized.");
  const existing = await db.marketingDelegation.findUnique({ where: { workspaceId_metaCampaignId: { workspaceId: a.workspace.id, metaCampaignId: v.metaCampaignId } } });
  const elig = candidateEligibility({ status: camp.status, dailyBudgetMinor: camp.dailyBudgetMinor, lifetimeBudgetMinor: camp.lifetimeBudgetMinor, managedByKomendly: v.metaCampaignId === m.campaignId, delegated: !!existing && existing.status !== "revoked" });
  if (!elig.eligible) throw new AdsHttpError(409, "not_eligible", elig.reason ?? "The team can't take this campaign.");

  const text = delegationConsentText({
    campaignName: camp.name || v.metaCampaignId, campaignId: v.metaCampaignId, adAccountName: adAccountNameFromText(m.authorizationText) ?? m.adAccountId,
    businessName: await businessNamePromise, dailyBudgetCeilingMinor: v.dailyBudgetCeilingMinor, monthlyLimitMinor: m.monthlyLimitMinor, currency: m.currency, keepRunningOnCancel: v.keepRunningOnCancel,
  });
  if (!captain && v.consentText !== null && v.consentText !== text) throw new AdsHttpError(409, "text_changed", "The consent text changed. Please read it again and confirm.", { consentText: text });

  const now = deps.now();
  const fields = {
    adAccountId: m.adAccountId, campaignName: camp.name || null, status: "active", state: "pending", stateReason: null, consentText: captain?.consentText ?? text, consentVersion: captain ? `captain:${DELEGATION_CONSENT_VERSION}` : DELEGATION_CONSENT_VERSION,
    consentedByUserId: a.user.id, consentedAt: now, dailyBudgetCeilingMinor: v.dailyBudgetCeilingMinor, keepRunningOnCancel: v.keepRunningOnCancel,
    revokeRequestedAt: null, revokedAt: null, revokedByUserId: null, lastCheckedAt: null, lastAnalyzedOn: null, lastSpendMinor: null, lastSpendMonth: null,
  };
  const row = await db.marketingDelegation.upsert({
    where: { workspaceId_metaCampaignId: { workspaceId: a.workspace.id, metaCampaignId: v.metaCampaignId } },
    create: { workspaceId: a.workspace.id, metaCampaignId: v.metaCampaignId, ...fields }, update: fields,
  });
  await db.marketingAction.create({ data: { workspaceId: a.workspace.id, role: "director", kind: "delegated", metaObjectId: v.metaCampaignId, summary: `You handed "${camp.name || v.metaCampaignId}" to the team, up to ${(v.dailyBudgetCeilingMinor / 100).toFixed(2)} ${m.currency} a day.`, evidence: { consentVersion: DELEGATION_CONSENT_VERSION, keepRunningOnCancel: v.keepRunningOnCancel } } });
  return view(row);
}

/** PATCH: revoke ("pause first, then release", done by the engine) or change what happens when the service ends. */
export async function changeDelegation(a: TeamAccess, id: string, body: unknown, d: Partial<DelegationDeps> = {}): Promise<DelegationView> {
  const deps = { ...defaults(), ...d };
  const { db } = deps;
  ownerOnly(a);
  const row = await db.marketingDelegation.findFirst({ where: { id, workspaceId: a.workspace.id } });
  if (!row) throw new AdsHttpError(404, "not_found", "We couldn't find that delegation.");
  const b = (body && typeof body === "object" ? body : {}) as { action?: unknown; keepRunningOnCancel?: unknown };
  if (row.status === "revoked") return view(row);
  if (b.action === "revoke") {
    if (row.status === "revoking") return view(row);
    const u = await db.marketingDelegation.update({ where: { id }, data: { status: "revoking", revokeRequestedAt: deps.now(), revokedByUserId: a.user.id } });
    await db.marketingAction.create({ data: { workspaceId: a.workspace.id, role: "director", kind: "delegation_ended", metaObjectId: row.metaCampaignId, summary: row.keepRunningOnCancel ? `You took "${row.campaignName ?? row.metaCampaignId}" back. It keeps running as you chose.` : `You took "${row.campaignName ?? row.metaCampaignId}" back. The team pauses it first, then lets go.` } });
    return view(u);
  }
  if (b.action === "keep_running" && typeof b.keepRunningOnCancel === "boolean") {
    if (row.status !== "active") throw new AdsHttpError(409, "not_active", "This delegation is already ending.");
    // The consent text changes with this choice, so a new consent text is stored with the new choice.
    const m = await activeMandate(db, a);
    const text = delegationConsentText({ campaignName: row.campaignName ?? row.metaCampaignId, campaignId: row.metaCampaignId, adAccountName: adAccountNameFromText(m.authorizationText) ?? m.adAccountId, businessName: await businessNameFor(db, a.workspace), dailyBudgetCeilingMinor: row.dailyBudgetCeilingMinor, monthlyLimitMinor: m.monthlyLimitMinor, currency: m.currency, keepRunningOnCancel: b.keepRunningOnCancel });
    const u = await db.marketingDelegation.update({ where: { id }, data: { keepRunningOnCancel: b.keepRunningOnCancel, consentText: text, consentVersion: DELEGATION_CONSENT_VERSION, consentedByUserId: a.user.id } });
    return view(u);
  }
  throw new AdsHttpError(400, "invalid", "Choose revoke, or what should happen to the campaign when you cancel.");
}
