// "Needs your OK": the web side. Lists the asks waiting for the owner, carries out an OK (pauses that ad on Facebook) or a "Not now",
// takes an OK back, and (cron) finds the weak ads worth asking about. Ask-first: nothing here pauses an ad without the owner's tap.
import { randomUUID } from "node:crypto";
import type { AdsWorkspace } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { metaAccess, metaActivateEnabled, requireMetaAccess } from "@/lib/ads/meta/access";
import { activateViaGraph } from "@/lib/ads/meta/core/graph-publisher";
import { setStatus } from "@/lib/ads/meta/core/team-graph";
import { AdsHttpError } from "@/lib/ads/workspace";
import { graphFor, recordAction, teamManagedCampaignIds } from "./db";
import {
  DEFAULT_NOTE, PROPOSALS_KILL_FLAG, approvedPauses, PROPOSAL_COOLDOWN_DAYS, PROPOSAL_DECIDED_EVENT, PROPOSAL_EVENT, PROPOSAL_TTL_DAYS, WHAT_HAPPENS, askLine, askedRecently, latestDecisions,
  numbersFor, parseProposalProps, pendingProposals, proposePauses, reasonFor, titleFor, type AdStat, type ProposalEventRow, type ProposalProps,
} from "./approvals";
import { readAccountCurrency, readAdStatuses, readAdWindowInsights } from "./meta-read";
import { needsReconnect, prepareToSpend, type RunningAccess } from "./server";

const DAY = 86_400_000;

export interface ApprovalRow {
  id: string;
  title: string;
  reason: string;
  numbers: Array<{ label: string; value: string }>;
  thumb: string | null;
  thumbIsVideo: boolean;
  createdAt: string;
  expiresAt: string;
  defaultNote: string;
  whatHappens: string;
}
export interface PausedRow { id: string; title: string; thumb: string | null; thumbIsVideo: boolean; pausedAt: string }
export interface ApprovalsView { rows: ApprovalRow[]; /** Ads the owner OK'd to pause and hasn't turned back on (newest 10). */ paused: PausedRow[]; /** An OK can be taken back (owner + "turn on" is enabled). */ canUndo: boolean }

/** The 4:5 feed picture, else 1:1, else any real size (never the "preview" poster: that one is for videos' covers elsewhere). */
function thumbOf(assets: Array<{ id: string; ratio: string; mime: string }>): { thumb: string | null; thumbIsVideo: boolean } {
  const pick = assets.find((x) => x.ratio === "4:5") ?? assets.find((x) => x.ratio === "1:1") ?? assets.find((x) => x.ratio === "9:16") ?? assets.find((x) => x.ratio === "preview");
  return { thumb: pick ? `/api/ads/assets/${pick.id}/preview` : null, thumbIsVideo: !!pick?.mime.startsWith("video/") };
}

async function eventRows(name: string, workspaceId: string, since: Date, take: number): Promise<ProposalEventRow[]> {
  return prisma.adsEvent.findMany({ where: { name, workspaceId, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, select: { createdAt: true, props: true }, take });
}

/** The asks nobody has answered yet and that haven't run out, newest first. */
export async function loadPendingProposals(workspaceId: string, now: Date = new Date()) {
  const since = new Date(now.getTime() - PROPOSAL_TTL_DAYS * DAY);
  const [proposals, decisions] = await Promise.all([eventRows(PROPOSAL_EVENT, workspaceId, since, 200), eventRows(PROPOSAL_DECIDED_EVENT, workspaceId, since, 500)]);
  return pendingProposals(proposals, decisions, now);
}

/** Asks waiting for this owner, with each ad's picture. */
export async function loadApprovals(ws: Pick<AdsWorkspace, "id">, role: string, now: Date = new Date()): Promise<ApprovalsView> {
  const since = now.getTime() - PROPOSAL_TTL_DAYS * DAY;
  const [allAsks, allAnswers] = await Promise.all([
    prisma.adsEvent.findMany({ where: { name: PROPOSAL_EVENT, workspaceId: ws.id }, orderBy: { createdAt: "desc" }, select: { createdAt: true, props: true }, take: 500 }),
    prisma.adsEvent.findMany({ where: { name: PROPOSAL_DECIDED_EVENT, workspaceId: ws.id }, orderBy: { createdAt: "desc" }, select: { createdAt: true, props: true }, take: 1000 }),
  ]);
  const pending = pendingProposals(
    allAsks.filter((r) => r.createdAt.getTime() >= since),
    allAnswers.filter((r) => r.createdAt.getTime() >= since),
    now,
  );
  const paused = approvedPauses(allAsks, allAnswers).slice(0, 10);
  const adIds = [...new Set([...pending.map((p) => p.props.adId), ...paused.map((p) => p.props.adId)].filter((x): x is string => !!x))];
  const ads = adIds.length ? await prisma.ad.findMany({ where: { id: { in: adIds }, workspaceId: ws.id }, select: { id: true, assets: { select: { id: true, ratio: true, mime: true } } } }) : [];
  const assetsOf = new Map(ads.map((a) => [a.id, a.assets]));
  const canUndo = role === "owner" && (await metaActivateEnabled({ id: ws.id }));
  return {
    canUndo,
    paused: paused.map((p) => ({ id: p.proposalId, title: p.props.headline ?? "Your ad", ...thumbOf(p.props.adId ? assetsOf.get(p.props.adId) ?? [] : []), pausedAt: p.pausedAt })),
    rows: pending.map((p) => ({
      id: p.props.proposalId, title: titleFor(p.props), reason: reasonFor(p.props), numbers: numbersFor(p.props),
      ...thumbOf(p.props.adId ? assetsOf.get(p.props.adId) ?? [] : []),
      createdAt: p.createdAt, expiresAt: p.expiresAt, defaultNote: DEFAULT_NOTE, whatHappens: WHAT_HAPPENS,
    })),
  };
}

/** How many asks are waiting (the sidebar and tab badge). Never throws: a badge must not break a page. */
export async function countApprovals(workspaceId: string, now: Date = new Date()): Promise<number> {
  try {
    return (await loadPendingProposals(workspaceId, now)).length;
  } catch {
    return 0;
  }
}

async function findProposal(workspaceId: string, proposalId: string): Promise<{ createdAt: Date; props: ProposalProps }> {
  const ev = await prisma.adsEvent.findFirst({ where: { name: PROPOSAL_EVENT, workspaceId, props: { path: ["proposalId"], equals: proposalId } }, select: { createdAt: true, props: true } });
  const props = ev ? parseProposalProps(ev.props) : null;
  if (!ev || !props) throw new AdsHttpError(404, "not_found", "We can't find that one.");
  return { createdAt: ev.createdAt, props };
}

async function currentDecision(workspaceId: string, proposalId: string) {
  const rows = await prisma.adsEvent.findMany({ where: { name: PROPOSAL_DECIDED_EVENT, workspaceId, props: { path: ["proposalId"], equals: proposalId } }, orderBy: { createdAt: "asc" }, select: { createdAt: true, props: true } });
  return latestDecisions(rows).get(proposalId) ?? null;
}

const recordDecision = (workspaceId: string, userId: string, proposalId: string, decision: "approved" | "declined" | "undone") =>
  prisma.adsEvent.create({ data: { name: PROPOSAL_DECIDED_EVENT, workspaceId, userId, props: { proposalId, decision } } });

/** "OK, do it" pauses that one ad on Facebook. "Not now" changes nothing and the ad keeps running. */
export async function decideApproval(a: RunningAccess, proposalId: string, decision: "approved" | "declined", now: Date = new Date()): Promise<{ decision: "approved" | "declined"; alreadyDone: boolean }> {
  await requireMetaAccess(a.workspace);
  const { createdAt, props } = await findProposal(a.workspace.id, proposalId);
  const done = await currentDecision(a.workspace.id, proposalId);
  if (done === "approved" || done === "declined") return { decision: done, alreadyDone: true };
  if (done === "undone") throw new AdsHttpError(409, "already_answered", "You already answered this one.");
  if (now.getTime() - createdAt.getTime() >= PROPOSAL_TTL_DAYS * DAY) throw new AdsHttpError(410, "expired", "This one ran out of time, so your ad kept running.");
  const name = props.headline ?? "your ad";

  if (decision === "declined") {
    await recordDecision(a.workspace.id, a.userId, proposalId, "declined");
    await recordAction(a.workspace.id, { kind: "approval_declined", campaignId: props.campaignId, summary: `You said not now to pausing “${name}”. It keeps running.`, evidence: { proposalId, via: "needs_your_ok" }, dedupeKey: `approval:${proposalId}:declined` });
    return { decision, alreadyDone: false };
  }

  // The ad must be one Komendly published for this workspace: never trust an id just because an event names it.
  const ours = await prisma.metaPublish.findFirst({ where: { metaAdId: props.metaAdId, status: "published", ad: { workspaceId: a.workspace.id } }, select: { id: true } });
  if (!ours) throw new AdsHttpError(404, "not_found", "We didn't create that ad.");
  const graph = await graphFor(a.workspace.id).catch((e) => { throw needsReconnect(e) ? new AdsHttpError(409, "meta_expired", "Your Facebook connection needs to be renewed. Reconnect, then try again.") : e; });
  try {
    await setStatus(graph, props.metaAdId, "PAUSED");
  } catch (e) {
    if (needsReconnect(e)) throw new AdsHttpError(409, "meta_expired", "Your Facebook connection needs to be renewed. Reconnect, then try again.");
    throw new AdsHttpError(502, "meta_unreachable", "Facebook didn't pause it. Your ad is still running. Try again in a minute.");
  }
  await recordDecision(a.workspace.id, a.userId, proposalId, "approved");
  await recordAction(a.workspace.id, { kind: "ad_paused", campaignId: props.campaignId, summary: `Ozzy paused “${name}” after you said OK.`, evidence: { proposalId, metaAdId: props.metaAdId, by: a.userId, via: "needs_your_ok" }, dedupeKey: `approval:${proposalId}:approved` });
  return { decision, alreadyDone: false };
}

/** Takes an OK back: turns that one ad on again (same rules as turning ads back on: owner, switch on, room under the limit). */
export async function undoApproval(a: RunningAccess, proposalId: string, now: Date = new Date()): Promise<void> {
  const { props } = await findProposal(a.workspace.id, proposalId);
  if ((await currentDecision(a.workspace.id, proposalId)) !== "approved") throw new AdsHttpError(409, "nothing_to_undo", "There's nothing to undo here.");
  const prep = await prepareToSpend(a, now);
  const { graph } = await prep.check();
  try {
    await activateViaGraph(graph, [props.metaAdId]);
  } catch (e) {
    if (needsReconnect(e)) throw new AdsHttpError(409, "meta_expired", "Your Facebook connection needs to be renewed. Reconnect, then try again.");
    throw new AdsHttpError(502, "meta_unreachable", "Facebook didn't turn it back on. Try again in a minute.");
  }
  await recordDecision(a.workspace.id, a.userId, proposalId, "undone");
  await recordAction(a.workspace.id, { kind: "approval_undone", campaignId: props.campaignId, summary: `You turned “${props.headline ?? "your ad"}” back on.`, evidence: { proposalId, metaAdId: props.metaAdId, by: a.userId }, dedupeKey: `approval:${proposalId}:undone` });
}

// ---------- the cron: find weak ads and ask ----------

export const proposalsKilled = async (): Promise<boolean> => (await prisma.adsFeatureFlag.count({ where: { key: PROPOSALS_KILL_FLAG, enabled: true } })) > 0;

/** Workspaces with at least one ad Komendly published. */
export async function workspacesWithPublishedAds(): Promise<string[]> {
  if (typeof prisma.$queryRaw === "function") {
    const rows = await prisma.$queryRaw<{ workspaceId: string }[]>`
      SELECT DISTINCT a."workspaceId"
      FROM "MetaPublish" mp
      JOIN "Ad" a ON a.id = mp."adId"
      WHERE mp.status = 'published' AND mp."metaAdId" IS NOT NULL
    `;
    return rows.map((r) => r.workspaceId);
  }
  const rows = await prisma.metaPublish.findMany({ where: { status: "published", metaAdId: { not: null } }, select: { ad: { select: { workspaceId: true } } }, orderBy: { createdAt: "desc" }, take: 5000 });
  return [...new Set(rows.map((r) => r.ad.workspaceId))];
}

export interface ProposeResult { workspaceId: string; created: number; skipped?: "no_access" | "not_connected" | "no_ads" | "needs_reconnect" | "read_failed" }

/** Reads each ad's last 7 days, and for the weak ones writes an ask. Never pauses anything itself. Meta unreadable = no asks. */
export async function proposeForWorkspace(ws: AdsWorkspace, now: Date = new Date()): Promise<ProposeResult> {
  const res: ProposeResult = { workspaceId: ws.id, created: 0 };
  if ((await metaAccess(ws)) !== "ok") return { ...res, skipped: "no_access" };
  if (!(await prisma.metaConnection.findUnique({ where: { workspaceId: ws.id }, select: { id: true } }))) return { ...res, skipped: "not_connected" };
  const [allRows, managed] = await Promise.all([
    prisma.metaPublish.findMany({
      where: { status: "published", metaAdId: { not: null }, campaignId: { not: null }, ad: { workspaceId: ws.id } },
      select: { metaAdId: true, campaignId: true, adAccountId: true, createdAt: true, adId: true, ad: { select: { headline: true } } },
    }),
    teamManagedCampaignIds(ws.id),
  ]);
  const rows = allRows.filter((r) => !r.campaignId || !managed.has(r.campaignId));
  if (!rows.length) return { ...res, skipped: "no_ads" };
  let graph;
  try { graph = await graphFor(ws.id); } catch { return { ...res, skipped: "needs_reconnect" }; }

  const stats: AdStat[] = [];
  let currency = "USD";
  try {
    const accounts = [...new Set(rows.map((r) => r.adAccountId).filter((x): x is string => !!x))];
    if (accounts.length !== 1) return { ...res, skipped: "read_failed" }; // two accounts could mean two currencies: don't compare them
    currency = await readAccountCurrency(graph, accounts[0]!);
    const ids = rows.map((r) => r.metaAdId!).filter((x, i, all) => all.indexOf(x) === i);
    const [statuses, insights] = await Promise.all([readAdStatuses(graph, ids), readAdWindowInsights(graph, accounts[0]!, ids, currency)]);
    for (const r of rows) {
      const st = statuses.get(r.metaAdId!);
      if (!st) continue; // Meta no longer knows this ad
      const i = insights.get(r.metaAdId!);
      stats.push({
        metaAdId: r.metaAdId!, adId: r.adId, campaignId: r.campaignId!, headline: r.ad.headline || null, active: st.effectiveStatus === "ACTIVE",
        ageDays: (now.getTime() - r.createdAt.getTime()) / DAY, spendMinor: i?.spendMinor ?? 0, sales: i?.sales ?? 0, leads: i?.leads ?? 0,
      });
    }
  } catch (e) {
    return { ...res, skipped: needsReconnect(e) ? "needs_reconnect" : "read_failed" };
  }

  const history = await eventRows(PROPOSAL_EVENT, ws.id, new Date(now.getTime() - PROPOSAL_COOLDOWN_DAYS * DAY), 500);
  for (const d of proposePauses(stats, currency)) {
    if (askedRecently(d.metaAdId, history, now)) continue;
    const proposalId = randomUUID();
    await prisma.adsEvent.create({ data: { name: PROPOSAL_EVENT, workspaceId: ws.id, props: { proposalId, ...d } } });
    await recordAction(ws.id, { kind: "approval_requested", campaignId: d.campaignId, summary: askLine(d), evidence: { proposalId, metaAdId: d.metaAdId, spentMinor: d.spentMinor, othersResults: d.othersResults }, dedupeKey: `approval:${proposalId}:requested` });
    res.created++;
  }
  return res;
}
