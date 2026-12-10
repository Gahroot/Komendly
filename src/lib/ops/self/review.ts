// Weekly "Ozzy for Komendly" review (pure). From the constraint list in revenue_snapshot, propose AT MOST 3 evidence-backed experiments
// for Komendly's OWN funnel, each tied to one Hormozi framework. Proposals only: every one is written as an exec_objective with
// status "proposed" + approval "needs_owner" (the existing executive page is where the owner approves), spend 0, reversible.
// This code can never spend, message customers, change prices/billing, or touch production code: the validator rejects any
// proposal that says so, and nothing here calls a sender, Stripe, Meta or git. AI wording is optional; deterministic fallback below.
// Frameworks (docs/revenue/hormozi-frameworks.md; books: $100M Offers, $100M Leads, $100M Money Models):
//   core_four ($100M Leads), lead_getters ($100M Leads), value_equation ($100M Offers), money_models ($100M Money Models).
import { FNV } from "../../exec/types";
import type { ObjectiveSpec } from "../../exec/objectives";

export const MAX_PROPOSALS = 3;
export const SELF_REVIEW_EVENT = "komendly_self_review";
export type Framework = "core_four" | "lead_getters" | "value_equation" | "money_models";
export const FRAMEWORK_CITATION: Record<Framework, string> = {
  core_four: "Hormozi, $100M Leads: the Core Four (warm outreach, free content, cold outreach, paid ads): more of what works before a new channel",
  lead_getters: "Hormozi, $100M Leads: lead getters (customers/referrals, affiliates, agencies, employees)",
  value_equation: "Hormozi, $100M Offers: value = dream outcome x likelihood / (time delay x effort); pull one lever at a time",
  money_models: "Hormozi, $100M Money Models: attraction -> upsell -> downsell -> continuity; fix the step where money is lost",
};

export interface ConstraintIn { key: string; label: string; confidence: string; evidence: string; severity?: number; action?: string }
export interface ReviewInput { week: string; stageLabel: string | null; constraints: ConstraintIn[]; runningExperimentKeys: string[]; recentProposalKeys: string[]; ownerAuthorizedSpendCents?: number }
export interface Proposal {
  key: string; constraintKey: string; framework: Framework; title: string; hypothesis: string; change: string; metric: string; target: number | null; windowDays: number;
  evidence: Array<{ level: "measured" | "inferred" | "assumed"; text: string }>; risks: string[]; ownerAsk: string;
}

/** What to try per constraint. Every entry is zero-spend, reversible, and names the framework lever. */
const PLAYBOOK: Record<string, { framework: Framework; title: string; change: string; metric: string; windowDays: number; lever: string }> = {
  traffic: { framework: "core_four", title: "Double down on the one free channel that already sends visitors", change: "Pick the single best first-touch channel from the scoreboard and publish/post to it every day for 14 days using existing systems (content queue, reels, free tools); add no new channel.", metric: "signups", windowDays: 14, lever: "more of what works before a new channel" },
  activation: { framework: "value_equation", title: "Cut time and effort to the first finished free pack", change: "Test one fewer input on the free-pack start form (the value equation's time delay and effort levers) as an A/B experiment on the existing experiments framework.", metric: "free_packs_finished", windowDays: 14, lever: "time delay and effort" },
  first_purchase: { framework: "value_equation", title: "Raise likelihood on the $9 unlock with verified proof", change: "A/B test the unlock page's proof block (real verified results only) against today's page; price unchanged.", metric: "unlocks", windowDays: 21, lever: "perceived likelihood of achievement" },
  upsell: { framework: "money_models", title: "Make the upsell the logical next step of the $9 purchase", change: "A/B test the post-purchase upsell framing (what they just bought leads to the next step) on the existing upsell surface; price unchanged.", metric: "unlocks", windowDays: 21, lever: "upsell offer after attraction" },
  delivery: { framework: "value_equation", title: "Lower failure and delay in delivery of the free pack", change: "Read the failed AdRun reasons from the last 30 days and file the top cause as a build_request for the owner to approve (no code is touched by this job).", metric: "free_packs_finished", windowDays: 14, lever: "time delay and likelihood" },
  outcomes: { framework: "lead_getters", title: "Get every paying customer one verified result inside 14 days", change: "Ask each paying customer (through the existing owner-approved follow-up templates only) to connect their store so a verified result can be recorded.", metric: "paying_customers", windowDays: 28, lever: "customers as lead getters (verified results become referrals)" },
  retention: { framework: "money_models", title: "Interview cancellers and save at the continuity step", change: "Review the last cancellation reasons and propose one change to the cancel-save flow for the owner to approve.", metric: "paying_customers", windowDays: 28, lever: "continuity offer" },
  economics: { framework: "money_models", title: "Keep to $0 paid spend until the first purchase pays for itself", change: "Hold and measure: no new paid spend; record the first-purchase margin each week and revisit when payback ratio is measurable.", metric: "paying_customers", windowDays: 28, lever: "get cash: first sale must fund acquisition" },
};
const FALLBACK = { framework: "core_four" as Framework, title: "Hold and measure the existing channels", change: "Keep every running system on and record weekly numbers; no new work until a constraint has enough observations.", metric: "signups", windowDays: 14, lever: "more of what works" };

/** Hard guard: proposals that say they spend, message customers, change prices/billing or edit production code are rejected. */
const FORBIDDEN = /\b(spend|budget|ad spend|raise (?:the )?cap|meta campaign|send (?:an? )?(?:email|message|dm|sms)|email (?:all|every|our)|message (?:customers|users)|cold email blast|change (?:the )?price|price (?:increase|cut|change)|discount|coupon|stripe|billing|refund|edit (?:the )?code|deploy|merge|commit|git |pull request|migration|prisma|src\/)\b/i;
export function proposalViolations(p: Pick<Proposal, "title" | "hypothesis" | "change" | "metric" | "evidence">): string[] {
  const out: string[] = [];
  const text = `${p.title} | ${p.hypothesis} | ${p.change}`;
  // "no new paid spend" style negations are fine: strip them before testing
  const cleaned = text.replace(/\b(?:no|zero|\$0|0)\s+(?:new\s+)?(?:paid\s+)?(?:ad\s+)?spend\b/gi, "").replace(/price unchanged|price stays|prices? (?:are|is) not changed/gi, "").replace(/\(?no code is touched[^)]*\)?/gi, "").replace(/using the existing owner-approved follow-up templates only/gi, "");
  if (FORBIDDEN.test(cleaned)) out.push("mentions spending, messaging customers, price/billing, or code changes (this job may only propose zero-spend, reversible experiments)");
  if (!p.hypothesis.trim() || p.hypothesis.trim().length < 15) out.push("no hypothesis");
  if (!p.metric.trim()) out.push("no metric");
  if (!p.evidence.length) out.push("no evidence");
  if (p.title !== FALLBACK.title && !p.evidence.some((e) => e.level === "measured" || e.level === "inferred")) out.push("only assumed evidence: it can justify measuring, not an experiment");
  return out;
}

export function proposalKey(week: string, constraintKey: string): string { return `kself-${week}-${constraintKey}-${FNV(`${week}:${constraintKey}`).slice(0, 6)}`; }

/** Deterministic proposals: top constraints with evidence that is not "insufficient", skipping ones already proposed/running. */
export function deterministicProposals(i: ReviewInput): Proposal[] {
  const usable = i.constraints.filter((c) => c.confidence !== "insufficient");
  const picks = (usable.length ? usable : i.constraints.slice(0, 1));
  const out: Proposal[] = [];
  for (const c of picks) {
    if (out.length >= MAX_PROPOSALS) break;
    const pb = PLAYBOOK[c.key] ?? FALLBACK;
    const key = proposalKey(i.week, c.key);
    if (i.recentProposalKeys.includes(key) || i.runningExperimentKeys.includes(key)) continue;
    const insufficient = c.confidence === "insufficient" || !usable.length;
    out.push({
      key, constraintKey: c.key, framework: insufficient ? "core_four" : pb.framework, title: insufficient ? FALLBACK.title : pb.title,
      hypothesis: insufficient ? `Evidence on "${c.label}" is below threshold; operating the existing channels will produce enough observations to name a constraint.` : `If we apply "${pb.lever}" to ${c.label}, then ${pb.metric.replace(/_/g, " ")} should rise within ${pb.windowDays} days, because ${c.evidence}`.slice(0, 480),
      change: insufficient ? FALLBACK.change : pb.change, metric: insufficient ? FALLBACK.metric : pb.metric, target: null, windowDays: insufficient ? FALLBACK.windowDays : pb.windowDays,
      evidence: [{ level: c.confidence === "measured" ? "measured" : c.confidence === "estimated" ? "inferred" : "assumed", text: `${c.label} (${c.confidence}): ${c.evidence}`.slice(0, 300) }],
      risks: ["Small samples: a difference over this window is an association, not proof.", "Zero spend and no customer messages; reversible by concluding the experiment."],
      ownerAsk: "Approve, reject or redirect this in /admin/ads/executive. Nothing starts until you do.",
    });
  }
  return out.filter((p) => proposalViolations(p).length === 0).slice(0, MAX_PROPOSALS);
}

export const REVIEW_JSON_SCHEMA = {
  type: "object", additionalProperties: false, required: ["proposals"],
  properties: { proposals: { type: "array", maxItems: MAX_PROPOSALS, items: { type: "object", additionalProperties: false, required: ["constraintKey", "title", "hypothesis", "change"], properties: { constraintKey: { type: "string" }, title: { type: "string", maxLength: 120 }, hypothesis: { type: "string", maxLength: 400 }, change: { type: "string", maxLength: 400 } } } } },
} as const;
export const REVIEW_SYSTEM = "You are Ozzy, the growth operator for Komendly itself. You only propose zero-spend, reversible experiments that answer ONE constraint, using Hormozi's frameworks. You never propose spending, messaging customers, price or billing changes, or code changes. Reply JSON only.";
export function reviewPrompt(i: ReviewInput): string {
  return [`Week ${i.week}. Stage: ${i.stageLabel ?? "unknown"}.`, "Constraints (ranked, with evidence and confidence):", ...i.constraints.slice(0, 4).map((c, n) => `${n + 1}. ${c.key} [${c.confidence}] ${c.label}: ${c.evidence}`), `Already running or proposed: ${[...i.runningExperimentKeys, ...i.recentProposalKeys].join(", ") || "none"}.`, `Propose at most ${MAX_PROPOSALS}. For each give constraintKey (one of the keys above), title, hypothesis (what moves and why, citing the evidence), change (one concrete zero-spend change).`].join("\n");
}

/** Merge model wording into the deterministic skeleton: only constraintKeys we already evidenced, only text that passes the guard; otherwise keep the fallback. */
export function mergeAi(base: Proposal[], ai: unknown): Proposal[] {
  const arr = (ai && typeof ai === "object" ? (ai as { proposals?: unknown }).proposals : null);
  if (!Array.isArray(arr)) return base;
  return base.map((b) => {
    const m = arr.find((x) => x && typeof x === "object" && (x as { constraintKey?: unknown }).constraintKey === b.constraintKey) as { title?: unknown; hypothesis?: unknown; change?: unknown } | undefined;
    if (!m) return b;
    const cand = { ...b, title: typeof m.title === "string" && m.title.trim() ? m.title.trim().slice(0, 120) : b.title, hypothesis: typeof m.hypothesis === "string" && m.hypothesis.trim() ? m.hypothesis.trim().slice(0, 400) : b.hypothesis, change: typeof m.change === "string" && m.change.trim() ? m.change.trim().slice(0, 400) : b.change };
    return proposalViolations(cand).length === 0 ? cand : b;
  });
}

/** Proposal -> ObjectiveSpec the existing executive page and coordinator already understand. spend 0, reversible, never auto-approved. */
export function toObjectiveSpec(p: Proposal, _week: string): ObjectiveSpec {
  return {
    id: `obj-${p.key}`, title: p.title, justification: `${p.hypothesis} Framework: ${FRAMEWORK_CITATION[p.framework]}.`.slice(0, 600), outcome: p.change.slice(0, 400), type: "experiment", strategy: p.framework === "value_equation" ? "offer_message_experiment" : "operate_existing_channels", constraintId: p.constraintKey,
    evidence: p.evidence.map((e) => ({ level: e.level, text: e.text, eventId: "revenue_snapshot" })), acceptance: [{ metric: p.metric, comparator: "observed", target: p.target, windowDays: p.windowDays }],
    authority: { spendCents: 0, reversible: true, actions: ["observe", "report", "start_experiment"] }, dependencies: [], risks: p.risks, verification: [`Compare ${p.metric} before/after over ${p.windowDays} days (growth_action ledger); treat as association, not proof.`], reassessWhen: ["The owner rejects or redirects it", `${p.windowDays} days have passed`, "The constraint changes"],
  };
}
