// The "How did your ads do?" loop, server side: record answers and stories, give the thank-you, decide what goes live,
// read what is live, and count it for the weekly email. No schema change: everything is AdsEvent rows
// (proof_checkin_answer, proof_submitted, proof_decision). Credits only through credits.ts.
import { prisma } from "@/lib/prisma";
import { applyCreditMutation, grantEditorPass } from "@/lib/ads/credits";
import { gatewayText } from "@/lib/ai-gateway/client";
import { presignGet } from "@/lib/ads/storage";
import { newestFinishedRunId } from "@/lib/ads/newest-pack-server";
import {
  PROOF_CHECK_SCHEMA, PROOF_CHECK_SYSTEM, PROOF_REWARD, PROOF_REWARD_NOTE, proofCheckPrompt, proofPassRef, proofRewardRef, verdictApproves, wantsAutoCheck,
  type ProofAnswer, type ProofDecider, type ProofDecision, type ProofInput,
} from "@/lib/ads/proof-loop";

const SUBMITTED = "proof_submitted";
const DECISION = "proof_decision";
const ANSWER = "proof_checkin_answer";

type Props = Record<string, unknown>;
const propsOf = (v: unknown): Props => (v && typeof v === "object" ? (v as Props) : {});
const s = (v: unknown): string => (typeof v === "string" ? v : "");

/** The customer's workspace and what we know to prefill (first name, brand) and their newest finished pack. Null = no such user. */
export async function proofPerson(userId: string): Promise<{ userId: string; workspaceId: string; firstName: string; brand: string; runId: string | null } | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true } });
  if (!user) return null;
  const ws = await prisma.adsWorkspace.findFirst({ where: { ownerId: userId, parentWorkspaceId: null }, orderBy: { createdAt: "asc" }, select: { id: true, name: true } });
  if (!ws) return null;
  const brand = await prisma.brandProfile.findFirst({ where: { workspaceId: ws.id }, orderBy: { createdAt: "asc" }, select: { name: true } }).catch(() => null);
  return { userId, workspaceId: ws.id, firstName: (user.name ?? "").trim().split(/\s+/)[0] ?? "", brand: (brand?.name ?? ws.name ?? "").trim(), runId: await newestFinishedRunId(ws.id) };
}

/** One tap on the four answers. The latest one is what counts; the first one stops the reminder. */
export async function recordProofAnswer(userId: string, answer: ProofAnswer): Promise<void> {
  const ws = await prisma.adsWorkspace.findFirst({ where: { ownerId: userId, parentWorkspaceId: null }, select: { id: true } });
  await prisma.adsEvent.create({ data: { name: ANSWER, userId, workspaceId: ws?.id ?? null, props: { answer, via: "email" } } });
}

/** The answer this person gave last (null = none). */
export async function latestProofAnswer(userId: string): Promise<ProofAnswer | null> {
  const e = await prisma.adsEvent.findFirst({ where: { name: ANSWER, userId }, orderBy: { createdAt: "desc" }, select: { props: true } });
  const a = s(propsOf(e?.props).answer);
  return a === "results" || a === "early" || a === "not_posted" || a === "not_right" ? a : null;
}

export async function alreadySubmitted(workspaceId: string): Promise<boolean> {
  return Boolean(await prisma.adsEvent.findFirst({ where: { name: SUBMITTED, workspaceId }, select: { id: true } }));
}

export interface SubmitResult { id: string; credits: number; editorPass: boolean }

/**
 * Save the form and give the thank-you. Same thank-you whatever was written. One submission per workspace (the credits
 * row is idempotent per workspace, so even a double tap pays once).
 */
export async function submitProof(person: { userId: string; workspaceId: string }, input: ProofInput, videoBytes: number | null): Promise<SubmitResult> {
  const row = await prisma.adsEvent.create({
    data: {
      name: SUBMITTED, userId: person.userId, workspaceId: person.workspaceId,
      props: {
        answer: input.answer, business: input.business.trim().slice(0, 120), made: input.made.trim().slice(0, 300), happened: input.happened.trim(),
        displayName: input.displayName.trim().slice(0, 80), consent: input.consent, videoKey: input.videoKey, videoBytes,
      },
    },
    select: { id: true },
  });
  const paid = await applyCreditMutation({ workspaceId: person.workspaceId, reason: "offer_bonus", delta: PROOF_REWARD.credits, stripeRef: proofRewardRef(person.workspaceId), note: PROOF_REWARD_NOTE });
  let pass = false;
  if (input.videoKey && PROOF_REWARD.editorPassForVideo) {
    pass = (await grantEditorPass(person.workspaceId, proofPassRef(person.workspaceId))).applied;
  }
  return { id: row.id, credits: paid.applied ? PROOF_REWARD.credits : 0, editorPass: pass };
}

export async function recordDecision(submissionId: string, decision: ProofDecision, by: ProofDecider, reason?: string): Promise<void> {
  await prisma.adsEvent.create({ data: { name: DECISION, props: { submissionId, decision, by, ...(reason ? { reason } : {}) } } });
}

/**
 * After a written story is saved: if it qualifies, ask the AI gateway to screen it (positive, first-person, no promise).
 * Approved = live. Anything else, including any gateway problem, = waiting for the founder's tap. Never throws.
 */
export async function autoDecide(submissionId: string, input: Pick<ProofInput, "answer" | "consent" | "videoKey" | "happened">): Promise<ProofDecision> {
  try {
    if (!wantsAutoCheck(input)) { await recordDecision(submissionId, "pending", "auto", "needs a person"); return "pending"; }
    const res = await gatewayText({ system: PROOF_CHECK_SYSTEM, prompt: proofCheckPrompt(input.happened.trim()), jsonSchema: PROOF_CHECK_SCHEMA as unknown as Record<string, unknown> }, { purpose: "proof_check", requester: "web", timeoutMs: 40_000 });
    const ok = verdictApproves(res.json);
    await recordDecision(submissionId, ok ? "approved" : "pending", "auto", ok ? "passed the checks" : "the check wasn't sure");
    return ok ? "approved" : "pending";
  } catch {
    await recordDecision(submissionId, "pending", "auto", "check unavailable").catch(() => undefined);
    return "pending";
  }
}

export interface ProofItem {
  id: string;
  displayName: string;
  business: string;
  quote: string;
  hasVideo: boolean;
  at: Date;
}

/** Latest decision per submission. */
async function latestDecisions(ids?: string[]): Promise<Map<string, { decision: ProofDecision; by: string }>> {
  const rows = await prisma.adsEvent.findMany({ where: { name: DECISION }, orderBy: { createdAt: "desc" }, take: 500, select: { props: true } });
  const out = new Map<string, { decision: ProofDecision; by: string }>();
  for (const r of rows) {
    const p = propsOf(r.props);
    const id = s(p.submissionId);
    const d = s(p.decision);
    if (!id || out.has(id) || (ids && !ids.includes(id)) || (d !== "approved" && d !== "rejected" && d !== "pending")) continue;
    out.set(id, { decision: d, by: s(p.by) });
  }
  return out;
}

function toItem(row: { id: string; props: unknown; createdAt: Date }): ProofItem | null {
  const p = propsOf(row.props);
  if (p.consent !== true || p.answer !== "results") return null;
  const quote = s(p.happened).trim();
  const displayName = s(p.displayName).trim();
  if (!quote || !displayName) return null;
  return { id: row.id, displayName, business: s(p.business).trim(), quote, hasVideo: Boolean(s(p.videoKey)), at: row.createdAt };
}

/** What is live on the site: consented stories whose latest decision is "approved". Never throws (empty = show nothing). */
export async function loadPublishedProof(limit = 3, preloaded?: Map<string, { decision: ProofDecision; by: string }>): Promise<ProofItem[]> {
  try {
    const decisions = preloaded ?? (await latestDecisions());
    const ids = [...decisions].filter(([, d]) => d.decision === "approved").map(([id]) => id);
    if (!ids.length) return [];
    const rows = await prisma.adsEvent.findMany({ where: { name: SUBMITTED, id: { in: ids } }, orderBy: { createdAt: "desc" }, take: limit, select: { id: true, props: true, createdAt: true } });
    return rows.flatMap((r) => { const i = toItem(r); return i ? [i] : []; });
  } catch {
    return [];
  }
}

/** One submission for the founder's approve/reject page (with a short video link when there is one). */
export async function loadSubmissionForReview(id: string): Promise<(ProofItem & { answer: string; consent: boolean; made: string; videoUrl: string | null; decision: ProofDecision | null }) | null> {
  const row = await prisma.adsEvent.findFirst({ where: { name: SUBMITTED, id }, select: { id: true, props: true, createdAt: true } });
  if (!row) return null;
  const p = propsOf(row.props);
  const decision = (await latestDecisions([id])).get(id)?.decision ?? null;
  const key = s(p.videoKey);
  return {
    id: row.id, displayName: s(p.displayName), business: s(p.business), quote: s(p.happened), hasVideo: Boolean(key), at: row.createdAt,
    answer: s(p.answer), consent: p.consent === true, made: s(p.made), videoUrl: key ? await presignGet(key, { seconds: 600 }).catch(() => null) : null, decision,
  };
}

/** A short-lived link to a live submission's video, or null (not live / no video). Used by the redirect route. */
export async function liveVideoUrl(id: string): Promise<string | null> {
  const dec = (await latestDecisions([id])).get(id);
  if (dec?.decision !== "approved") return null;
  const row = await prisma.adsEvent.findFirst({ where: { name: SUBMITTED, id }, select: { props: true } });
  const p = propsOf(row?.props);
  if (p.consent !== true) return null;
  const key = s(p.videoKey);
  return key ? presignGet(key, { seconds: 600 }) : null;
}

/** Waiting for the founder: consented stories with no decision or a pending one. */
export async function loadPendingProof(now: Date = new Date(), days = 45, preloaded?: Map<string, { decision: ProofDecision; by: string }>): Promise<ProofItem[]> {
  const since = new Date(now.getTime() - days * 86_400_000);
  const [rows, decisions] = await Promise.all([
    prisma.adsEvent.findMany({ where: { name: SUBMITTED, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 50, select: { id: true, props: true, createdAt: true } }),
    preloaded ? Promise.resolve(preloaded) : latestDecisions(),
  ]);
  return rows.flatMap((r) => { const i = toItem(r); const d = decisions.get(r.id)?.decision; return i && (!d || d === "pending") ? [i] : []; });
}

export interface ProofStats {
  asked: number;
  answers: Record<ProofAnswer, number>;
  stories: number;
  privateFeedback: number;
  live: number;
  waiting: number;
}

/** The numbers for the Monday email, from the first send date on. */
export async function loadProofStats(since: Date, now: Date = new Date()): Promise<ProofStats> {
  const [asked, answers, subs, decisions] = await Promise.all([
    prisma.adsEvent.findMany({ where: { name: "email_sent", createdAt: { gte: since }, props: { path: ["kind"], string_starts_with: "proof_checkin" } }, select: { userId: true } }),
    prisma.adsEvent.findMany({ where: { name: ANSWER, createdAt: { gte: since } }, orderBy: { createdAt: "asc" }, select: { userId: true, props: true } }),
    prisma.adsEvent.findMany({ where: { name: SUBMITTED, createdAt: { gte: since } }, select: { props: true } }),
    latestDecisions(),
  ]);
  const [pending, live] = await Promise.all([
    loadPendingProof(now, 45, decisions),
    loadPublishedProof(50, decisions),
  ]);
  const latest = new Map<string, string>();
  for (const a of answers) latest.set(a.userId ?? "", s(propsOf(a.props).answer));
  const counts: Record<ProofAnswer, number> = { results: 0, early: 0, not_posted: 0, not_right: 0 };
  for (const a of latest.values()) if (a in counts) counts[a as ProofAnswer]++;
  const stories = subs.filter((r) => propsOf(r.props).answer === "results").length;
  return { asked: new Set(asked.map((x) => x.userId)).size, answers: counts, stories, privateFeedback: subs.length - stories, live: live.length, waiting: pending.length };
}
