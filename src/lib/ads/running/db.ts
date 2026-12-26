// Prisma-backed loaders and deps for the "Running ads" page and the limit cron (web only).
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { graphVersion } from "@/lib/ads/meta/config";
import { loadMetaToken } from "@/lib/ads/meta/connection";
import { GraphClient } from "@/lib/ads/meta/core/graph-publisher";
import { DEFAULT_DAILY_BUDGET_MINOR } from "@/lib/ads/meta/core/publish";
import type { ActionRecord, EnforceDeps, OurCampaign } from "./enforce";
import { PROPOSAL_DECIDED_EVENT, PROPOSAL_EVENT, latestDecisions, parseProposalProps } from "./approvals";
import { LIMIT_EVENT, parseLimitProps, type MonthlyLimit } from "./limit";
import type { CronCampaign } from "./state";

/** Global stop for every limit action (pause and restart). AdsFeatureFlag, same pattern as team_ops_kill. */
export const LIMITS_KILL_FLAG = "meta_limits_kill";

/** The campaigns Komendly published for this workspace, newest first, with the published rows a restart needs. */
export async function loadOurCampaigns(workspaceId: string): Promise<Array<OurCampaign & { createdAt: Date; budgetMinor: number | null }>> {
  const rows = await prisma.metaPublish.findMany({
    where: { status: "published", campaignId: { not: null }, ad: { workspaceId } },
    select: { campaignId: true, adSetId: true, metaAdId: true, status: true, adAccountId: true, jobId: true, createdAt: true, ad: { select: { headline: true } } },
    orderBy: { createdAt: "desc" },
  });
  const byCampaign = new Map<string, typeof rows>();
  for (const r of rows) byCampaign.set(r.campaignId!, [...(byCampaign.get(r.campaignId!) ?? []), r]);
  const jobIds = [...new Set(rows.map((r) => r.jobId).filter((x): x is string => !!x))];
  const jobs = jobIds.length ? await prisma.adJob.findMany({ where: { id: { in: jobIds } }, select: { id: true, payload: true } }) : [];
  const budgetOf = new Map(jobs.map((j) => [j.id, (j.payload as { budget?: unknown } | null)?.budget]));
  return [...byCampaign].map(([campaignId, rs]) => {
    const b = budgetOf.get(rs[0]!.jobId ?? "");
    return {
      campaignId, adAccountId: rs[0]!.adAccountId, rows: rs.map(({ campaignId: c, adSetId, metaAdId, status }) => ({ campaignId: c, adSetId, metaAdId, status })),
      jobId: rs[0]!.jobId, headline: rs[0]!.ad.headline || null, adSets: new Set(rs.map((r) => r.adSetId).filter(Boolean)).size,
      createdAt: rs[0]!.createdAt, budgetMinor: typeof b === "number" && b > 0 ? b : DEFAULT_DAILY_BUDGET_MINOR,
    };
  });
}

export async function loadLimit(workspaceId: string): Promise<MonthlyLimit | null> {
  const e = await prisma.adsEvent.findFirst({ where: { name: LIMIT_EVENT, workspaceId }, orderBy: { createdAt: "desc" }, select: { props: true } });
  return e ? parseLimitProps(e.props) : null;
}

/** Workspaces that have a limit (newest limit event per workspace wins; one that no longer parses means no limit). */
export async function workspacesWithLimit(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ workspaceId: string; props: unknown }[]>`
    SELECT DISTINCT ON ("workspaceId") "workspaceId", props
    FROM "AdsEvent"
    WHERE name = ${LIMIT_EVENT} AND "workspaceId" IS NOT NULL
    ORDER BY "workspaceId", "createdAt" DESC`;
  const out: string[] = [];
  for (const r of rows) {
    if (parseLimitProps(r.props)) out.push(r.workspaceId);
  }
  return out;
}

/** Our newest completed action per campaign: a limit stop (and its month), a restart, or the owner's own pause/resume. */
export async function loadLastActions(workspaceId: string, campaignIds: string[]): Promise<Map<string, CronCampaign["last"]>> {
  const out = new Map<string, CronCampaign["last"]>();
  if (!campaignIds.length) return out;
  const rows = await prisma.$queryRaw<{ metaObjectId: string; kind: string; evidence: unknown }[]>`
    SELECT DISTINCT ON ("metaObjectId") "metaObjectId", kind, evidence
    FROM "MarketingAction"
    WHERE "workspaceId" = ${workspaceId}
      AND outcome = 'done'
      AND "metaObjectId" = ANY(${campaignIds})
      AND kind = ANY(${["capped", "uncapped", "owner_paused", "owner_resumed"]})
    ORDER BY "metaObjectId", "createdAt" DESC`;
  for (const r of rows) {
    if (r.kind === "capped") {
      const month = (r.evidence as { month?: unknown } | null)?.month;
      out.set(r.metaObjectId, typeof month === "string" ? { kind: "capped", month } : { kind: "owner" });
    } else out.set(r.metaObjectId, r.kind === "uncapped" ? { kind: "uncapped" } : { kind: "owner" });
  }
  return out;
}

/** Writes one line of the activity feed. A repeated dedupeKey is ignored (retried ticks). */
export async function recordAction(workspaceId: string, a: { kind: string; summary: string; campaignId?: string; evidence?: Record<string, unknown>; outcome?: "done" | "failed"; dedupeKey?: string; role?: string }): Promise<void> {
  try {
    await prisma.marketingAction.create({
      data: { workspaceId, role: a.role ?? "director", kind: a.kind, summary: a.summary.slice(0, 500), outcome: a.outcome ?? "done", evidence: (a.evidence ?? undefined) as Prisma.InputJsonValue | undefined, metaObjectId: a.campaignId, dedupeKey: a.dedupeKey },
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return;
    throw e;
  }
}

export async function graphFor(workspaceId: string): Promise<GraphClient> {
  const token = await loadMetaToken(workspaceId);
  if (token.mode !== "graph") throw new Error("Meta is connected in a mode we can't read ads with.");
  return new GraphClient({ accessToken: token.accessToken, version: graphVersion() });
}

/**
 * Meta ad ids the owner said OK to pause ("Needs your OK") and has not turned back on. Turning a whole campaign back on (by hand, or by
 * the limit cron when a new month starts) must leave these paused: the owner decided that, and only the owner undoes it.
 */
export async function approvedPausedAdIds(workspaceId: string): Promise<Set<string>> {
  const [asks, answers] = await Promise.all([
    prisma.adsEvent.findMany({ where: { name: PROPOSAL_EVENT, workspaceId }, select: { createdAt: true, props: true }, take: 2000 }),
    prisma.adsEvent.findMany({ where: { name: PROPOSAL_DECIDED_EVENT, workspaceId }, select: { createdAt: true, props: true }, take: 4000 }),
  ]);
  const decided = latestDecisions(answers);
  const out = new Set<string>();
  for (const a of asks) {
    const p = parseProposalProps(a.props);
    if (p && decided.get(p.proposalId) === "approved") out.add(p.metaAdId);
  }
  return out;
}

/** Campaigns currently operated autonomously by Growth Autopilot (`MarketingMandate` / active `MarketingDelegation`). */
export async function teamManagedCampaignIds(workspaceId: string): Promise<Set<string>> {
  const [mandate, delegations] = await Promise.all([
    prisma.marketingMandate.findUnique({ where: { workspaceId }, select: { campaignId: true } }),
    prisma.marketingDelegation.findMany({ where: { workspaceId, status: { in: ["active", "revoking"] } }, select: { metaCampaignId: true } }),
  ]);
  const ids = new Set<string>();
  if (mandate?.campaignId) ids.add(mandate.campaignId);
  for (const d of delegations) if (d.metaCampaignId) ids.add(d.metaCampaignId);
  return ids;
}

export const defaultEnforceDeps: EnforceDeps = {
  killed: async () => (await prisma.adsFeatureFlag.count({ where: { key: LIMITS_KILL_FLAG, enabled: true } })) > 0,
  limit: loadLimit,
  campaigns: async (workspaceId) => {
    const [all, managed] = await Promise.all([loadOurCampaigns(workspaceId), teamManagedCampaignIds(workspaceId)]);
    return all.filter((c) => !managed.has(c.campaignId));
  },
  last: loadLastActions,
  pausedAds: approvedPausedAdIds,
  graph: graphFor,
  record: async (workspaceId, a: ActionRecord) => {
    if (a.kind === "needs_reconnect") return recordAction(workspaceId, { kind: "needs_reconnect", summary: a.summary, dedupeKey: a.dedupeKey });
    return recordAction(workspaceId, { kind: a.kind, summary: a.summary, campaignId: a.campaignId, evidence: a.evidence, outcome: a.outcome, dedupeKey: a.dedupeKey });
  },
};
