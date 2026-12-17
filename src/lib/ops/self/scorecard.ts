// Daily komendly_scorecard (PRD §9 / §11.7): ONE rollup of Komendly's own growth, built from numbers the system already measures
// (revenue_snapshot economics, scoreboard, first10, the owner_intervention log, the growth_action ledger). Pure: the loader
// (scorecard-load.ts) gathers facts, this file only does arithmetic and labelling.
//
// Honesty rules baked in:
//  * every number is labelled measured / estimated / insufficient (same vocabulary and thresholds as src/lib/revenue/economics.ts);
//  * comparisons use COMPLETED periods only (Mon-Sun UTC weeks that have ended), vs the previous completed period and vs a RECORDED baseline;
//  * retention is computed only from cohorts old enough (day 30/60/90 already elapsed); otherwise value=null + "N cohorts not old enough";
//  * "unattended cycle" = a UTC day where the system did autonomous work AND the intervention log has zero rows. Idle days are not cycles.
//    It can only count what was LOGGED: off-app human work is invisible unless logged (scripts/log-intervention.ts).
import { confidenceFor, MIN_N_MEASURED, MIN_N_ESTIMATED, type Confidence } from "../../revenue/economics";
import { DEFAULT_MINUTES } from "../qa/owner-intervention";
import { GROWTH_METRICS, type LedgerRow, type MetricReading } from "../../exec/growth-action";
import type { SelfAdCap, SelfMandate } from "../../exec/komendly-self";

export const SCORECARD_EVENT = "komendly_scorecard";
export const BASELINE_EVENT = "komendly_baseline";
/** Unattended cycles needed before the proof may be claimed (PRD: "over multiple real operating cycles"). Below it the card says "not yet a claim". */
export const MIN_CYCLES_FOR_CLAIM = 14;
export const DAY_MS = 86_400_000;

export interface Labeled { value: number | null; confidence: Confidence; n: number; note?: string }
const lab = (value: number | null, n: number, confidence?: Confidence, note?: string): Labeled => ({ value, n, confidence: value === null ? "insufficient" : confidence ?? confidenceFor(n), ...(note ? { note } : {}) });
/** An observed event count: directly measured (even when 0), the sample-size thresholds apply to RATES, not counts. */
const count = (n: number, note?: string): Labeled => lab(n, n, "measured", note);

export interface PeriodFacts {
  label: string; start: string; end: string; // end exclusive
  signups: number; paidSignups: number; firstPurchases: number; paidFirstPurchases: number;
  grossRevenueCents: number; recurringRevenueCents: number; refundCents: number; refundCount: number; paymentCount: number;
  generationCostCents: number | null; metaSpendCents: number; metaSpendRows: number;
  interventions: { total: number; exceptional: number; routine: number; minutes: number; minutesDefaulted: number };
}
export interface RetentionCohort { workspaceId: string; firstRecurringAt: string; churnedAt: string | null }
export interface DayFacts { day: string; actions: number; interventions: number; exceptional: number }
export interface BaselineRecord { recordedAt: string; period: string; metrics: Record<string, Labeled> }

export interface ScorecardInput {
  now: Date;
  /** Completed periods only, oldest first (the last one is "the period"). */
  periods: PeriodFacts[];
  baseline: BaselineRecord | null;
  cohorts: RetentionCohort[];
  infraMonthlyCents: number;
  /** Last N completed UTC days, oldest first. */
  days: DayFacts[];
  economics: { payingCustomers: number; mrrCents: number | null; mrrConfidence: Confidence; signups30d: number; freePacks30d: number; unlocksTotal: number; replies30d: number | null; netRevenueCents30d: number } | null;
  stageLabel: string | null; revenueSnapshotDay: string | null;
  constraints: Array<{ key: string; label: string; confidence: string; evidence: string }>;
  first10: { verified: number; target: number; excluded: number };
  scoreboardWeek: { week: string; signupTotal: number; paymentTotal: number; revenueCents: number; metaSignups: number; metaPayments: number } | null;
  ledger: LedgerRow[];
  selfAds: { cap: SelfAdCap; mandate: SelfMandate | null };
}

export interface ComparedMetric { key: string; label: string; unit: "count" | "cents" | "pct" | "minutes"; current: Labeled; previous: Labeled | null; baseline: Labeled | null; vsPrevious: number | null; vsBaseline: number | null }
export interface Scorecard {
  business: "komendly"; day: string; generatedAt: string;
  period: { label: string; start: string; end: string } | null; previousPeriod: string | null;
  metrics: Record<string, Labeled>; comparison: ComparedMetric[];
  retention: Array<{ days: 30 | 60 | 90; eligible: number; retained: number; notYetElapsed: number; rate: Labeled }>;
  unattended: { windowDays: number; operatingCycles: number; unattendedCycles: number; noExceptionCycles: number; attendedCycles: number; idleDays: number; currentStreak: number; claim: string };
  paidAcquisition: { spendCents: number | null; spendLabel: Confidence; signups: number; purchases: number; capCentsPerDay: number; mandateStatus: string; note: string };
  first10: { verified: number; target: number; excluded: number };
  scoreboardWeek: ScorecardInput["scoreboardWeek"];
  ledger: { total: number; measuring: number; due: number; measured: number; improved: number; worse: number; flat: number; insufficient: number; notExecuted: number };
  currentMetrics: Record<string, MetricReading>;
  revenueSnapshotDay: string | null; stage: string | null; constraints: ScorecardInput["constraints"];
  acquisition?: ReturnType<typeof import("./acquisition").entryCohorts>;
  packTest?: import("./pack-outcomes").PackReport;
  briefLine: string; lines: string[];
}

// ---------- periods ----------
/** The `n` most recent COMPLETED Mon-Sun UTC weeks as [start, end) ISO strings, oldest first. */
export function completedWeeks(now: Date, n: number): Array<{ label: string; start: string; end: string }> {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const dow = (new Date(midnight).getUTCDay() + 6) % 7; // Mon=0
  const thisMonday = midnight - dow * DAY_MS; // the current (incomplete) week starts here: it is excluded
  return Array.from({ length: n }, (_, i) => {
    const start = thisMonday - (n - i) * 7 * DAY_MS;
    const end = start + 7 * DAY_MS;
    return { label: `${new Date(start).toISOString().slice(0, 10)}..${new Date(end - DAY_MS).toISOString().slice(0, 10)}`, start: new Date(start).toISOString(), end: new Date(end).toISOString() };
  });
}
/** The last `n` completed UTC days as YYYY-MM-DD, oldest first (today excluded). */
export function completedDays(now: Date, n: number): string[] {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: n }, (_, i) => new Date(midnight - (n - i) * DAY_MS).toISOString().slice(0, 10));
}

// ---------- metrics ----------
export function periodMetrics(p: PeriodFacts, infraMonthlyCents: number): Record<string, Labeled> {
  // Account-wide spend cannot be attributed to Komendly. A cap is not a receipt.
  const spendLabeled = lab(null, p.metaSpendRows, "insufficient", p.metaSpendRows ? "Account totals only; Komendly campaign spend not isolated" : "No provider spend evidence");
  const net = p.grossRevenueCents - p.refundCents;
  const infra = infraMonthlyCents > 0 ? Math.round((infraMonthlyCents * 7) / 30) : null;
  const cogsKnown = p.generationCostCents !== null;
  const margin = net > 0 && cogsKnown ? Math.round(((net - (p.generationCostCents ?? 0) - (infra ?? 0)) / net) * 1000) / 10 : null;

  return {
    signups: count(p.signups),
    paid_signups: count(p.paidSignups, "first touch from Meta (fbclid / meta utm)"),
    first_purchases: count(p.firstPurchases),
    paid_first_purchases: count(p.paidFirstPurchases),
    paid_spend_cents: spendLabeled,
    paid_cac_cents: lab(null, p.paidFirstPurchases, "insufficient", "Requires attributed acquisition spend and paid first purchases"),
    gross_revenue_cents: count(p.grossRevenueCents, "Stripe-backed purchased/renewed events, internal and test accounts removed"),
    recurring_revenue_cents: count(p.recurringRevenueCents),
    refund_cents: count(p.refundCents),
    refund_count: count(p.refundCount),
    net_revenue_cents: count(net),
    gross_margin_pct: margin === null ? lab(null, p.paymentCount, "insufficient", net > 0 ? "generation cost unknown" : "no net revenue this period") : lab(margin, p.paymentCount, confidenceFor(p.paymentCount, infra === null || !cogsKnown), `(net revenue - AI generation cost${infra === null ? "" : " - prorated infra"}) / net revenue${infra === null ? "; INFRA_MONTHLY_CENTS is not set so infrastructure is counted as 0 (margin overstated)" : ""}`),
    interventions: count(p.interventions.total, "only interventions that were logged"),
    interventions_exceptional: count(p.interventions.exceptional),
    labor_minutes: lab(p.interventions.total ? p.interventions.minutes : null, p.interventions.total, "estimated", p.interventions.total === 0 ? "no logged intervention (off-app work is invisible unless logged)" : `${p.interventions.minutesDefaulted} of ${p.interventions.total} entries used a default (${DEFAULT_MINUTES.routine}/${DEFAULT_MINUTES.exceptional} min routine/exceptional)`),
  };
}

const META: Array<{ key: string; label: string; unit: ComparedMetric["unit"]; lowerIsBetter?: boolean }> = [
  { key: "signups", label: "Sign-ups", unit: "count" }, { key: "paid_signups", label: "Paid-acquired sign-ups", unit: "count" },
  { key: "first_purchases", label: "First purchases", unit: "count" }, { key: "paid_first_purchases", label: "Paid first purchases", unit: "count" },
  { key: "paid_spend_cents", label: "Paid acquisition spend", unit: "cents" }, { key: "paid_cac_cents", label: "Paid CAC", unit: "cents", lowerIsBetter: true },
  { key: "gross_revenue_cents", label: "Gross revenue", unit: "cents" }, { key: "recurring_revenue_cents", label: "Recurring revenue", unit: "cents" },
  { key: "refund_cents", label: "Refunds", unit: "cents", lowerIsBetter: true }, { key: "net_revenue_cents", label: "Net revenue", unit: "cents" },
  { key: "gross_margin_pct", label: "Gross margin", unit: "pct" }, { key: "interventions", label: "Interventions logged", unit: "count", lowerIsBetter: true },
  { key: "labor_minutes", label: "Operational labor (est.)", unit: "minutes", lowerIsBetter: true },
];
const delta = (a: Labeled | null | undefined, b: Labeled | null | undefined) => (a && b && a.value !== null && b.value !== null ? Math.round((a.value - b.value) * 100) / 100 : null);

export function retentionFor(cohorts: readonly RetentionCohort[], now: Date): Scorecard["retention"] {
  return ([30, 60, 90] as const).map((days) => {
    const elapsed = cohorts.filter((c) => now.getTime() - new Date(c.firstRecurringAt).getTime() >= days * DAY_MS);
    const retained = elapsed.filter((c) => !c.churnedAt || new Date(c.churnedAt).getTime() - new Date(c.firstRecurringAt).getTime() >= days * DAY_MS).length;
    const notYet = cohorts.length - elapsed.length;
    const rate = elapsed.length === 0
      ? lab(null, 0, "insufficient", cohorts.length ? `${notYet} subscriber(s) not yet ${days} days old: no retention exists to report` : "no subscribers yet")
      : lab(Math.round((retained / elapsed.length) * 1000) / 10, elapsed.length, confidenceFor(elapsed.length), `${retained}/${elapsed.length} subscribers old enough were still subscribed at day ${days}; ${notYet} not yet old enough`);
    return { days, eligible: elapsed.length, retained, notYetElapsed: notYet, rate };
  });
}

export function unattendedFrom(days: readonly DayFacts[]): Scorecard["unattended"] {
  const op = days.filter((d) => d.actions > 0);
  const un = op.filter((d) => d.interventions === 0);
  let streak = 0;
  for (let i = op.length - 1; i >= 0 && op[i]!.interventions === 0; i--) streak++;
  const n = un.length;
  const claim = "Corrected count (confirmed dispatch and optimizer changes only; off-platform labor unknown): " + (n === 0 ? "no unattended cycle yet" : n < MIN_CYCLES_FOR_CLAIM ? `${n} unattended cycle(s): not yet a claim (need ${MIN_CYCLES_FOR_CLAIM}+ real operating cycles)` : `${n} unattended cycles over ${days.length} days (logged interventions only)`);
  return { windowDays: days.length, operatingCycles: op.length, unattendedCycles: n, noExceptionCycles: op.filter((d) => d.exceptional === 0).length, attendedCycles: op.length - n, idleDays: days.length - op.length, currentStreak: streak, claim };
}

const usd = (c: number | null) => (c === null ? "n/a" : `$${(c / 100).toFixed(c % 100 === 0 ? 0 : 2)}`);
const tag = (l: Labeled) => (l.confidence === "measured" ? "" : ` (${l.confidence})`);

export function buildScorecard(i: ScorecardInput): Scorecard {
  const last = i.periods[i.periods.length - 1] ?? null;
  const prev = i.periods.length > 1 ? i.periods[i.periods.length - 2]! : null;
  const cur = last ? periodMetrics(last, i.infraMonthlyCents) : {};
  const pm = prev ? periodMetrics(prev, i.infraMonthlyCents) : null;
  const sameAsBaseline = !!last && i.baseline?.period === last.label;
  const comparison: ComparedMetric[] = last ? META.map((m) => ({
    key: m.key, label: m.label, unit: m.unit, current: cur[m.key]!, previous: pm?.[m.key] ?? null, baseline: i.baseline?.metrics[m.key] ?? null,
    vsPrevious: delta(cur[m.key], pm?.[m.key]), vsBaseline: sameAsBaseline ? null : delta(cur[m.key], i.baseline?.metrics[m.key]),
  })) : [];
  const retention = retentionFor(i.cohorts, i.now);
  const unattended = unattendedFrom(i.days);
  const L = i.ledger;
  const v = (x: string) => L.filter((r) => r.outcome?.verdict === x).length;
  const ledger = { total: L.length, measuring: L.filter((r) => r.state === "measuring").length, due: L.filter((r) => r.state === "due").length, measured: L.filter((r) => r.state === "measured").length, improved: v("improved"), worse: v("worse"), flat: v("flat"), insufficient: v("insufficient"), notExecuted: v("not_executed") };
  const nowIso = i.now.toISOString();
  const e = i.economics;
  const currentMetrics: Record<string, MetricReading> = {};
  if (e) {
    const put = (metric: (typeof GROWTH_METRICS)[number], value: number) => { currentMetrics[metric] = { metric, value, n: value, confidence: "measured", at: nowIso }; };
    put("signups_30d", e.signups30d); put("free_packs_finished_30d", e.freePacks30d); put("unlocks_total", e.unlocksTotal); put("paying_customers", e.payingCustomers); if (e.replies30d !== null) put("replies_30d", e.replies30d); put("net_revenue_cents_30d", e.netRevenueCents30d);
  }
  const spend = cur.paid_spend_cents ?? lab(null, 0);
  const day = nowIso.slice(0, 10);
  const lines: string[] = [];
  if (last) {
    const g = (k: string) => cur[k]!;
    lines.push(`Completed week ${last.label}: ${g("signups").value} sign-ups (${g("paid_signups").value} paid-acquired), ${g("first_purchases").value} first purchases, ${usd(g("net_revenue_cents").value)} net revenue (${usd(g("recurring_revenue_cents").value)} recurring, ${usd(g("refund_cents").value)} refunded).`);
    lines.push(`Paid acquisition: ${usd(spend.value)} spent${tag(spend)}, CAC ${usd(g("paid_cac_cents").value)}${tag(g("paid_cac_cents"))}; gross margin ${g("gross_margin_pct").value === null ? "n/a" : `${g("gross_margin_pct").value}%`}${tag(g("gross_margin_pct"))}.`);
    lines.push(`Labor: ${g("interventions").value} logged intervention(s) (${g("interventions_exceptional").value} exceptional), ${g("labor_minutes").value === null ? "time unknown" : `~${g("labor_minutes").value} min (estimated)`}.`);
  } else lines.push("No completed period yet: nothing to compare.");
  lines.push(`Unattended cycles (last ${unattended.windowDays} days): ${unattended.unattendedCycles}/${unattended.operatingCycles} operating cycles; ${unattended.claim}.`);
  lines.push(`Retention: ${retention.map((r) => `d${r.days} ${r.rate.value === null ? "n/a (not elapsed)" : `${r.rate.value}% (${r.rate.confidence})`}`).join(", ")}.`);
  lines.push(`First 10 independent payers: ${i.first10.verified}/${i.first10.target} verified.`);
  lines.push(`Growth ledger: ${ledger.total} entries including proposals, ${ledger.measured} with an outcome (${ledger.improved} improved, ${ledger.worse} worse, ${ledger.flat} flat, ${ledger.insufficient} insufficient, ${ledger.notExecuted} not executed).`);
  lines.push(`Own-ads authority: ${i.selfAds.cap.enabled ? `up to ${usd(i.selfAds.cap.dailyCapCents)}/day (founder-set)` : "closed ($0)"}.`);
  const briefLine = last
    ? `Komendly scorecard (week ${last.label}): ${cur.signups!.value} sign-ups, ${cur.first_purchases!.value} first purchases, ${usd(cur.net_revenue_cents!.value)} net; ${cur.interventions!.value} logged interventions; corrected unattended cycles (logged labor only) ${unattended.unattendedCycles}/${unattended.operatingCycles}${unattended.unattendedCycles < MIN_CYCLES_FOR_CLAIM ? " (not yet a claim)" : ""}.`
    : "Komendly scorecard: no completed period yet.";
  return {
    business: "komendly", day, generatedAt: nowIso, period: last ? { label: last.label, start: last.start, end: last.end } : null, previousPeriod: prev?.label ?? null,
    metrics: cur, comparison, retention, unattended,
    paidAcquisition: { spendCents: spend.value, spendLabel: spend.confidence, signups: last?.paidSignups ?? 0, purchases: last?.paidFirstPurchases ?? 0, capCentsPerDay: i.selfAds.cap.dailyCapCents, mandateStatus: i.selfAds.mandate?.status ?? "none", note: i.selfAds.cap.reasons[0] ?? "" },
    first10: i.first10, scoreboardWeek: i.scoreboardWeek, ledger, currentMetrics, revenueSnapshotDay: i.revenueSnapshotDay, stage: i.stageLabel, constraints: i.constraints.slice(0, 3), briefLine, lines,
  };
}

/** The baseline is the first completed period's metrics (recorded once; re-record deliberately with scripts/komendly-self-seed.ts --rebaseline). */
export function baselineFrom(sc: Scorecard): BaselineRecord | null {
  return sc.period ? { recordedAt: sc.generatedAt, period: sc.period.label, metrics: sc.metrics } : null;
}
export { MIN_N_MEASURED, MIN_N_ESTIMATED };
