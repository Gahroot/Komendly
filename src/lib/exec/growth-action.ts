// growth_action ledger: one append-only AdsEvent per AUTONOMOUS growth action Komendly's own system takes (PRD §9: "real attributable
// operating evidence"). Each row carries the hypothesis, the BEFORE metric reading, the window after which the AFTER metric is read,
// and a revert reference. A second event, growth_action_outcome, is written ONLY after the window has elapsed (never early, never
// invented): improved / worse / flat / insufficient / not_executed. Pure TS + a loose db surface (engine copies src/lib/exec/).
// No new table: AdsEvent is the store (additive, nothing to push). Writers: engine/src/exec/coordinate.ts (exec dispatches) and
// src/lib/ops/self/review-server.ts (weekly "Ozzy for Komendly" experiment proposals). Anything else that acts on Komendly's growth
// autonomously should call recordGrowthAction too, so the scorecard can count cycles it ran without a human.
import { asObj, type ExecDb } from "./types";

export const GROWTH_ACTION_EVENT = "growth_action";
export const GROWTH_ACTION_OUTCOME_EVENT = "growth_action_outcome";
export const MAX_WINDOW_DAYS = 90;
/** Below this many events on either side a before/after difference is noise, so the verdict is "insufficient". */
export const MIN_EVENTS_FOR_VERDICT = 5;
export const FLAT_BAND = 0.1;

export type ReadingConfidence = "measured" | "estimated" | "insufficient";
export interface MetricReading { metric: string; value: number | null; n: number; confidence: ReadingConfidence; at: string; note?: string }
export interface RevertRef { kind: "none" | "flag" | "experiment" | "event" | "manual"; ref: string; note?: string }
export interface GrowthActionInput {
  /** Producer, e.g. "exec_dispatch" | "ozzy_for_komendly". */
  source: string;
  /** Stable id within the source (dispatch key, proposal key): (source, sourceId) is the idempotency key. */
  sourceId: string;
  kind: string;
  summary: string;
  hypothesis: string;
  before: MetricReading | null;
  windowDays: number;
  revert: RevertRef;
  objectiveId?: string | null;
  /** false for proposals that only take effect after the owner approves (outcome then reads "not_executed" unless it ran). */
  executed?: boolean;
  /** exp_defined key to look for when deciding whether a proposed experiment ever ran. */
  refKey?: string | null;
}

/** Canonical metric names shared by the ledger and the daily komendly_scorecard (`currentMetrics`). */
export const GROWTH_METRICS = ["signups_30d", "free_packs_finished_30d", "unlocks_total", "paying_customers", "replies_30d", "net_revenue_cents_30d"] as const;
export type GrowthMetric = (typeof GROWTH_METRICS)[number];
const METRIC_ALIASES: Record<string, GrowthMetric> = { signups: "signups_30d", sign_ups: "signups_30d", signups_30d: "signups_30d", free_packs_finished: "free_packs_finished_30d", free_packs_finished_30d: "free_packs_finished_30d", unlocks: "unlocks_total", unlocks_total: "unlocks_total", paying_customers: "paying_customers", replies: "replies_30d", replies_30d: "replies_30d", net_revenue_cents_30d: "net_revenue_cents_30d" };
/** Map an objective/acceptance metric name to a canonical one, or null (then no before-metric is recorded: unknown stays unknown). */
export const canonicalMetric = (name: string | null | undefined): GrowthMetric | null => (name ? METRIC_ALIASES[name.trim().toLowerCase()] ?? null : null);

/** Before-reading from the coordinator's `measured.metrics` map (observed counts). null when the metric is not measurable. */
export function readingFromMetrics(metrics: Record<string, number>, name: string | null | undefined, now: Date): MetricReading | null {
  const m = canonicalMetric(name);
  const raw = name ? metrics[name] ?? (m ? metrics[m] : undefined) : undefined;
  if (!m || typeof raw !== "number" || !Number.isFinite(raw)) return null;
  return { metric: m, value: raw, n: raw, confidence: "measured", at: now.toISOString() };
}

export function validateGrowthAction(i: GrowthActionInput): string[] {
  const e: string[] = [];
  if (!i.source.trim() || !i.sourceId.trim()) e.push("source and sourceId are required");
  if (!i.kind.trim()) e.push("kind is required");
  if (i.summary.trim().length < 5) e.push("summary is required");
  if (i.hypothesis.trim().length < 10) e.push("a hypothesis is required (what should move, and why)");
  if (!(i.windowDays >= 1 && i.windowDays <= MAX_WINDOW_DAYS)) e.push(`windowDays must be 1..${MAX_WINDOW_DAYS}`);
  if (i.revert.kind === "none" ? !i.revert.note?.trim() : !i.revert.ref.trim()) e.push("a revert reference is required (or kind 'none' with a note saying why nothing needs reverting)");
  if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(`${i.summary} ${i.hypothesis}`)) e.push("no email addresses in the ledger");
  return e;
}

export const growthActionDedupeKey = (i: Pick<GrowthActionInput, "source" | "sourceId">) => `${i.source}:${i.sourceId}`;

export function buildGrowthActionProps(i: GrowthActionInput, now: Date): Record<string, unknown> {
  const errs = validateGrowthAction(i);
  if (errs.length) throw new Error(`invalid growth_action: ${errs.join("; ")}`);
  return {
    business: "komendly", autonomous: true, dedupeKey: growthActionDedupeKey(i), source: i.source, sourceId: i.sourceId, kind: i.kind.trim(),
    summary: i.summary.trim().slice(0, 300), hypothesis: i.hypothesis.trim().slice(0, 500), before: i.before, windowDays: i.windowDays,
    measureAfter: new Date(now.getTime() + i.windowDays * 86_400_000).toISOString(), revert: i.revert, objectiveId: i.objectiveId ?? null,
    executed: i.executed !== false, refKey: i.refKey ?? null, recordedAt: now.toISOString(),
  };
}

/** Idempotent per (source, sourceId). Never throws for a duplicate; throws for an invalid action (callers decide: coordinators swallow). */
export async function recordGrowthAction(db: ExecDb, i: GrowthActionInput, now = new Date()): Promise<{ recorded: boolean; id: string | null }> {
  const props = buildGrowthActionProps(i, now);
  const dup = await db.adsEvent.findFirst({ where: { name: GROWTH_ACTION_EVENT, props: { path: ["dedupeKey"], equals: props.dedupeKey } }, select: { id: true } });
  if (dup) return { recorded: false, id: dup.id as string };
  const row = await db.adsEvent.create({ data: { name: GROWTH_ACTION_EVENT, props } });
  return { recorded: true, id: (row?.id as string | undefined) ?? null };
}

// ---------- outcomes ----------
export type OutcomeVerdict = "improved" | "worse" | "flat" | "insufficient" | "not_executed";
export function judgeOutcome(before: MetricReading | null, after: MetricReading | null, o: { lowerIsBetter?: boolean } = {}): { verdict: OutcomeVerdict; note: string } {
  if (!before || before.value === null) return { verdict: "insufficient", note: "no before-metric was recorded, so no change can be claimed" };
  if (!after || after.value === null) return { verdict: "insufficient", note: "the after-metric could not be read" };
  if (before.metric !== after.metric) return { verdict: "insufficient", note: "before and after measure different metrics" };
  if (Math.max(before.value, after.value) < MIN_EVENTS_FOR_VERDICT) return { verdict: "insufficient", note: `fewer than ${MIN_EVENTS_FOR_VERDICT} events on both sides: a difference this small is noise` };
  const base = Math.max(Math.abs(before.value), 1);
  const rel = (after.value - before.value) / base;
  if (Math.abs(rel) <= FLAT_BAND) return { verdict: "flat", note: `${before.value} -> ${after.value} (within ±${FLAT_BAND * 100}%)` };
  const up = rel > 0;
  return { verdict: up !== Boolean(o.lowerIsBetter) ? "improved" : "worse", note: `${before.value} -> ${after.value} (${(rel * 100).toFixed(0)}%); association over a window, not proof of cause` };
}

export interface LedgerRow {
  id: string; dedupeKey: string; kind: string; summary: string; hypothesis: string; recordedAt: string; measureAfter: string; windowDays: number;
  before: MetricReading | null; revert: RevertRef; executed: boolean; refKey: string | null;
  state: "measuring" | "due" | "measured"; outcome: { verdict: OutcomeVerdict; after: MetricReading | null; note: string; settledAt: string } | null;
}
const asReading = (v: unknown): MetricReading | null => { const o = asObj(v); return typeof o.metric === "string" ? (o as unknown as MetricReading) : null; };

export function foldGrowthActions(actions: ReadonlyArray<{ id: string; props: unknown }>, outcomes: ReadonlyArray<{ props: unknown }>, now: Date): LedgerRow[] {
  const out = new Map<string, Record<string, unknown>>();
  for (const o of outcomes) { const p = asObj(o.props); if (typeof p.actionId === "string" && !out.has(p.actionId)) out.set(p.actionId, p); }
  return actions.map((a) => {
    const p = asObj(a.props), oc = out.get(a.id);
    const measureAfter = String(p.measureAfter ?? "");
    const due = measureAfter !== "" && new Date(measureAfter).getTime() <= now.getTime();
    return {
      id: a.id, dedupeKey: String(p.dedupeKey ?? ""), kind: String(p.kind ?? ""), summary: String(p.summary ?? ""), hypothesis: String(p.hypothesis ?? ""),
      recordedAt: String(p.recordedAt ?? ""), measureAfter, windowDays: Number(p.windowDays ?? 0), before: asReading(p.before),
      revert: { kind: (asObj(p.revert).kind as RevertRef["kind"]) ?? "none", ref: String(asObj(p.revert).ref ?? ""), note: asObj(p.revert).note as string | undefined },
      executed: p.executed !== false, refKey: typeof p.refKey === "string" ? p.refKey : null,
      state: oc ? "measured" : due ? "due" : "measuring",
      outcome: oc ? { verdict: String(oc.verdict) as OutcomeVerdict, after: asReading(oc.after), note: String(oc.note ?? ""), settledAt: String(oc.settledAt ?? "") } : null,
    } satisfies LedgerRow;
  });
}

export async function loadGrowthLedger(db: ExecDb, now: Date, days = 120): Promise<LedgerRow[]> {
  const since = new Date(now.getTime() - days * 86_400_000);
  const [a, o] = await Promise.all([
    db.adsEvent.findMany({ where: { name: GROWTH_ACTION_EVENT, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 500, select: { id: true, props: true } }),
    db.adsEvent.findMany({ where: { name: GROWTH_ACTION_OUTCOME_EVENT, createdAt: { gte: since } }, orderBy: { createdAt: "desc" }, take: 1000, select: { props: true } }),
  ]);
  return foldGrowthActions(a, o, now);
}

/**
 * Write outcomes for actions whose window has elapsed. `measure` reads the CURRENT value of a canonical metric (the daily scorecard's
 * `currentMetrics`); `ran` says whether a proposed action ever took effect. Windows still open are left alone (no early verdicts).
 */
export async function settleGrowthActions(db: ExecDb, now: Date, measure: (metric: string) => MetricReading | null, ran: (row: LedgerRow) => Promise<boolean>): Promise<{ settled: number; open: number }> {
  const rows = await loadGrowthLedger(db, now);
  let settled = 0;
  for (const r of rows) {
    if (r.state !== "due") continue;
    let verdict: OutcomeVerdict, after: MetricReading | null = null, note: string;
    if (!r.executed && !(await ran(r))) { verdict = "not_executed"; note = "the proposal was never put into effect, so there is nothing to attribute"; }
    else { after = r.before ? measure(r.before.metric) : null; ({ verdict, note } = judgeOutcome(r.before, after)); }
    await db.adsEvent.create({ data: { name: GROWTH_ACTION_OUTCOME_EVENT, props: { business: "komendly", actionId: r.id, dedupeKey: r.dedupeKey, verdict, after, note, settledAt: now.toISOString() } } });
    settled++;
  }
  return { settled, open: rows.filter((r) => r.state === "measuring").length };
}
