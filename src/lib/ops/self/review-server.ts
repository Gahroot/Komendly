// Weekly "Ozzy for Komendly" runner: latest revenue_snapshot constraints -> <=3 proposals (AI wording via the gateway, deterministic
// fallback) -> exec_objective (proposed, needs_owner) + growth_action ledger rows. Never spends, messages, reprices or touches code.
import { prisma } from "@/lib/prisma";
import { webText } from "@/lib/ads/auto-reply-server";
import { EXEC_EVENTS } from "@/lib/exec/governance";
import { isoWeek } from "@/lib/exec/load";
import { recordGrowthAction, readingFromMetrics } from "@/lib/exec/growth-action";
import { loadRunningExperiments } from "@/lib/revenue/experiments";
import { SELF_AD_ACCOUNT, SELF_AD_PROPOSAL_EVENT, SELF_MANDATE_EVENT, buildSelfAdProposal, effectiveSelfAdCap, foldSelfMandate } from "@/lib/exec/komendly-self";
import { FRAMEWORK_CITATION, MAX_PROPOSALS, REVIEW_JSON_SCHEMA, REVIEW_SYSTEM, SELF_REVIEW_EVENT, deterministicProposals, mergeAi, proposalViolations, reviewPrompt, toObjectiveSpec, type ConstraintIn, type Proposal } from "./review";
import { buildLiveScorecard } from "./scorecard-server";

export const SELF_REVIEW_FLAG = "sys_komendly_self_review";
/* eslint-disable @typescript-eslint/no-explicit-any */
const db = prisma as any;
const obj = (v: unknown): Record<string, any> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : {});

export async function runSelfReview(now = new Date(), opts: { apply: boolean; useAi?: boolean } = { apply: true, useAi: true }) {
  const week = isoWeek(now);
  const snap = await db.adsEvent.findFirst({ where: { name: "revenue_snapshot" }, orderBy: { createdAt: "desc" }, select: { props: true } });
  const sp = obj(snap?.props);
  const constraints: ConstraintIn[] = (Array.isArray(sp.constraints) ? sp.constraints : []).map((c: any) => ({ key: String(c.key), label: String(c.label), confidence: String(c.confidence), evidence: String(c.evidence ?? "") }));
  if (!constraints.length) return { week, skipped: "no revenue_snapshot constraints yet (nothing to reason from)", proposals: [] as Proposal[], source: "none" as const, recorded: 0 };
  const [running, recent] = await Promise.all([
    loadRunningExperiments(db).catch(() => []),
    db.adsEvent.findMany({ where: { name: SELF_REVIEW_EVENT, createdAt: { gte: new Date(now.getTime() - 28 * 86_400_000) } }, select: { props: true } }).catch(() => []),
  ]);
  const input = { week, stageLabel: typeof obj(sp.stage).label === "string" ? obj(sp.stage).label : null, constraints, runningExperimentKeys: running.map((r: any) => r.key as string), recentProposalKeys: recent.map((r: any) => String(obj(r.props).key ?? "")) };
  let proposals = deterministicProposals(input);
  let source: "ai" | "deterministic" = "deterministic";
  if (opts.useAi !== false && proposals.length) {
    try { const r = await webText({ system: REVIEW_SYSTEM, prompt: reviewPrompt(input), jsonSchema: REVIEW_JSON_SCHEMA as unknown as Record<string, unknown> }); const merged = mergeAi(proposals, r.json ?? safeJson(r.text)); if (JSON.stringify(merged) !== JSON.stringify(proposals)) source = "ai"; proposals = merged; } catch { /* gateway off/timeout: keep the deterministic proposals */ }
  }
  proposals = proposals.filter((p) => proposalViolations(p).length === 0).slice(0, MAX_PROPOSALS);
  if (!opts.apply) return { week, proposals, source, recorded: 0 };
  const sc = await buildLiveScorecard(now).catch(() => null);
  let recorded = 0;
  for (const p of proposals) {
    const spec = toObjectiveSpec(p, week);
    await prisma.adsEvent.create({ data: { name: EXEC_EVENTS.objective, props: JSON.parse(JSON.stringify({ spec, status: "proposed", approval: "needs_owner", week, title: spec.title, source: "komendly_self_review" })) } });
    await prisma.adsEvent.create({ data: { name: SELF_REVIEW_EVENT, props: { key: p.key, week, constraintKey: p.constraintKey, framework: p.framework, citation: FRAMEWORK_CITATION[p.framework], aiWording: source === "ai", objectiveId: spec.id } } });
    await recordGrowthAction(db, {
      source: "ozzy_for_komendly", sourceId: p.key, kind: "experiment_proposal", summary: p.title, hypothesis: p.hypothesis, executed: false, refKey: spec.id, objectiveId: spec.id, windowDays: Math.max(7, p.windowDays),
      before: sc ? readingFromMetrics(Object.fromEntries(Object.entries(sc.currentMetrics).map(([k, v]) => [k, v.value ?? NaN])), p.metric, now) : null,
      revert: { kind: "event", ref: spec.id, note: "Reject or abandon the exec_objective; nothing runs until the owner approves." },
    }, now).catch(() => undefined);
    recorded++;
  }
  // Ask-first own-ads proposal: only when the owner has opened a cap. Never executable by code.
  const cap = effectiveSelfAdCap(foldSelfMandate(await db.adsEvent.findMany({ where: { name: SELF_MANDATE_EVENT }, orderBy: { createdAt: "desc" }, take: 1, select: { props: true } }).catch(() => [])));
  let adProposal = false;
  const top = constraints[0];
  if (cap.enabled && top?.key === "traffic" && top.confidence !== "insufficient" && !(await db.adsEvent.findFirst({ where: { name: SELF_AD_PROPOSAL_EVENT, props: { path: ["week"], equals: week } }, select: { id: true } }))) {
    const props = buildSelfAdProposal({ kind: "launch_purchase_campaign", title: `Test a Purchase-objective campaign on ${SELF_AD_ACCOUNT.name}`, rationale: "Traffic is the top measured constraint and the owner has opened a daily cap.", dailyBudgetCents: cap.dailyCapCents, hypothesis: "Paid traffic optimised on Purchase will produce first purchases at a CAC below first-sale margin.", evidence: [`${top.label}: ${top.evidence}`] }, cap, now);
    await prisma.adsEvent.create({ data: { name: SELF_AD_PROPOSAL_EVENT, props: { ...props, week } } });
    adProposal = true;
  }
  return { week, proposals, source, recorded, adProposal };
}
function safeJson(t: string): unknown { try { return JSON.parse(t); } catch { return null; } }
