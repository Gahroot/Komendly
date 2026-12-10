// Reads the facts for the daily komendly_scorecard. READ-ONLY, loose db (web Prisma client, or a script's). Reuses the revenue
// economics loader (internal/test accounts and test-mode Stripe money already removed), the exec scoreboard counts and the
// existing event tables: no parallel data store. Every read fails soft; an unreadable source becomes null/insufficient, never a guess.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { channelOfTouch, loadEconomicsInput, netRefunds, type EconomicsInput } from "../../revenue/economics";
import { loadScoreboardCounts } from "../../exec/scoreboard-counts";
import { foldSelfMandate, effectiveSelfAdCap, SELF_MANDATE_EVENT } from "../../exec/komendly-self";
import { loadGrowthLedger } from "../../exec/growth-action";
import { DEFAULT_MINUTES } from "../qa/owner-intervention";
import { BASELINE_EVENT, completedDays, completedWeeks, type BaselineRecord, type DayFacts, type PeriodFacts, type RetentionCohort, type ScorecardInput } from "./scorecard";

type Db = { [k: string]: any };
const soft = async <T,>(f: () => Promise<T>, d: T): Promise<T> => { try { return await f(); } catch { return d; } };
const obj = (v: unknown): Record<string, any> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, any>) : {});
const DAY = 86_400_000;

export interface LoadExtras {
  scoreboardWeeks: Array<{ week: string; signupTotal: number; paymentTotal: number; revenueCents: number; signups: Record<string, number>; payments: Record<string, number> }> | null;
  first10: { verified: number; target: number; excluded: number } | null;
  env?: Record<string, string | undefined>;
}

export async function loadScorecardInput(db: Db, now: Date, x: LoadExtras): Promise<ScorecardInput> {
  const weeks = completedWeeks(now, 2);
  const dayList = completedDays(now, 28);
  const earliest = new Date(Math.min(new Date(weeks[0]!.start).getTime(), new Date(`${dayList[0]}T00:00:00Z`).getTime()));
  const eco: EconomicsInput | null = await soft(() => loadEconomicsInput(db, now, 90, x.env ?? process.env), null);
  const real = new Set<string>([...(eco?.signups ?? []).map((s) => s.workspaceId), ...(eco?.payments ?? []).map((p) => p.workspaceId)]);
  const channelOfWs = new Map((eco?.signups ?? []).map((s) => [s.workspaceId, channelOfTouch(s.touch)] as const));
  const firstPayAt = new Map<string, number>();
  for (const p of [...(eco?.payments ?? [])].sort((a, b) => a.at.getTime() - b.at.getTime())) if (!firstPayAt.has(p.workspaceId)) firstPayAt.set(p.workspaceId, p.at.getTime());

  const [refundRows, runRows, spendRows, ivRows, actionRows, dispatchRows, optRows, churnRows, snap, baselineRow, mandateRows, counts, replies] = await Promise.all([
    soft<any[]>(() => db.adsRefund.findMany({ where: { createdAt: { gte: earliest } }, select: { id: true, workspaceId: true, stripeRefundId: true, amountCents: true, createdAt: true } }), []),
    soft<any[] | null>(() => db.adRun.findMany({ where: { createdAt: { gte: earliest } }, select: { workspaceId: true, costMicros: true, createdAt: true } }), null),
    soft<any[]>(() => db.adsEvent.findMany({ where: { name: "ad_spend", createdAt: { gte: new Date(earliest.getTime() - 3 * DAY) } }, select: { props: true } }), []),
    soft<any[]>(() => db.adsEvent.findMany({ where: { name: "owner_intervention", createdAt: { gte: earliest } }, select: { props: true, createdAt: true }, take: 5000 }), []),
    soft<any[]>(() => db.adsEvent.findMany({ where: { name: "growth_action", createdAt: { gte: earliest } }, select: { createdAt: true }, take: 5000 }), []),
    soft<any[]>(() => db.adsEvent.findMany({ where: { name: "exec_dispatch", createdAt: { gte: earliest } }, select: { props: true, createdAt: true }, take: 5000 }), []),
    soft<any[]>(() => db.adsEvent.findMany({ where: { name: "optimizer_action", createdAt: { gte: earliest } }, select: { props: true, createdAt: true }, take: 2000 }), []),
    soft<any[]>(() => db.adsEvent.findMany({ where: { name: "churned", workspaceId: { not: null } }, select: { workspaceId: true, createdAt: true } }), []),
    soft<any>(() => db.adsEvent.findFirst({ where: { name: "revenue_snapshot" }, orderBy: { createdAt: "desc" }, select: { props: true } }), null),
    soft<any>(() => db.adsEvent.findFirst({ where: { name: BASELINE_EVENT }, orderBy: { createdAt: "desc" }, select: { props: true } }), null),
    soft<any[]>(() => db.adsEvent.findMany({ where: { name: SELF_MANDATE_EVENT }, orderBy: { createdAt: "desc" }, take: 1, select: { props: true } }), []),
    soft(() => loadScoreboardCounts(db, now), null),
    soft(async () => { const w = { name: "email_replied", createdAt: { gte: new Date(now.getTime() - 30 * DAY) } }; const [a, b] = await Promise.all([db.adsEvent.count({ where: w }), db.adsEvent.count({ where: { ...w, props: { path: ["auto"], equals: true } } })]); return Math.max(0, a - b); }, null as number | null),
  ]);

  const inRange = (t: Date | number, w: { start: string; end: string }) => { const ms = typeof t === "number" ? t : t.getTime(); return ms >= new Date(w.start).getTime() && ms < new Date(w.end).getTime(); };
  const periods: PeriodFacts[] = weeks.map((w) => {
    const sigs = (eco?.signups ?? []).filter((s) => inRange(s.at, w));
    const pays = (eco?.payments ?? []).filter((p) => inRange(p.at, w));
    const firsts = [...firstPayAt].filter(([, t]) => inRange(t, w)).map(([ws]) => ws);
    const refunds = refundRows.filter((r) => real.has(r.workspaceId) && inRange(r.createdAt, w));
    const nr = netRefunds(refunds.map((r) => ({ id: r.id, workspaceId: r.workspaceId, stripeRefundId: r.stripeRefundId, amountCents: r.amountCents })), eco?.payments ?? []);
    const sp = spendRows.filter((r) => { const d = String(obj(r.props).day ?? ""); return d >= w.start.slice(0, 10) && d < w.end.slice(0, 10); });
    const iv = ivRows.filter((r) => inRange(r.createdAt, w)).map((r) => { const p = obj(r.props); const cls = p.class === "routine" ? "routine" : "exceptional"; const reported = typeof p.minutes === "number"; return { cls, minutes: reported ? p.minutes : DEFAULT_MINUTES[cls as "routine" | "exceptional"], defaulted: !reported }; });
    return {
      label: w.label, start: w.start, end: w.end, signups: sigs.length, paidSignups: sigs.filter((s) => channelOfTouch(s.touch) === "meta_paid").length,
      firstPurchases: firsts.length, paidFirstPurchases: firsts.filter((ws) => channelOfWs.get(ws) === "meta_paid").length,
      grossRevenueCents: pays.reduce((t, p) => t + p.amountCents, 0), recurringRevenueCents: pays.filter((p) => p.recurring).reduce((t, p) => t + p.amountCents, 0),
      refundCents: nr.refundCents, refundCount: nr.refundCount, paymentCount: pays.length,
      generationCostCents: runRows ? Math.round(runRows.filter((r) => real.has(r.workspaceId) && inRange(r.createdAt, w)).reduce((t, r) => t + Number(r.costMicros ?? 0), 0) / 10_000) : null,
      metaSpendCents: sp.reduce((t, r) => t + (Number(obj(r.props).amountCents) || 0), 0), metaSpendRows: sp.length,
      interventions: { total: iv.length, exceptional: iv.filter((r) => r.cls === "exceptional").length, routine: iv.filter((r) => r.cls === "routine").length, minutes: iv.reduce((t, r) => t + r.minutes, 0), minutesDefaulted: iv.filter((r) => r.defaulted).length },
    };
  });

  const bucket = (rows: any[], pred: (r: any) => boolean = () => true) => { const m = new Map<string, number>(); for (const r of rows) if (pred(r)) { const d = new Date(r.createdAt).toISOString().slice(0, 10); m.set(d, (m.get(d) ?? 0) + 1); } return m; };
  const act = [bucket(actionRows), bucket(dispatchRows, (r) => ["executed", "queued"].includes(String(obj(r.props).status))), bucket(optRows, (r) => obj(r.props).ok !== false)];
  const ivAll = bucket(ivRows), ivExc = bucket(ivRows, (r) => obj(r.props).class !== "routine");
  const days: DayFacts[] = dayList.map((d) => ({ day: d, actions: act.reduce((t, m) => t + (m.get(d) ?? 0), 0), interventions: ivAll.get(d) ?? 0, exceptional: ivExc.get(d) ?? 0 }));

  const churnAt = new Map<string, string>();
  for (const c of [...churnRows].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())) if (!churnAt.has(c.workspaceId)) churnAt.set(c.workspaceId, new Date(c.createdAt).toISOString());
  const firstRecurring = new Map<string, Date>();
  for (const p of [...(eco?.payments ?? [])].sort((a, b) => a.at.getTime() - b.at.getTime())) if (p.recurring && !firstRecurring.has(p.workspaceId)) firstRecurring.set(p.workspaceId, p.at);
  const cohorts: RetentionCohort[] = [...firstRecurring].map(([workspaceId, at]) => ({ workspaceId, firstRecurringAt: at.toISOString(), churnedAt: (() => { const c = churnAt.get(workspaceId); return c && new Date(c).getTime() >= at.getTime() ? c : null; })() }));

  const sp = obj(snap?.props), se = obj(sp.economics);
  const pay30 = (eco?.payments ?? []).filter((p) => p.at.getTime() >= now.getTime() - 30 * DAY).reduce((t, p) => t + p.amountCents, 0);
  const ref30 = refundRows.filter((r) => real.has(r.workspaceId) && new Date(r.createdAt).getTime() >= now.getTime() - 30 * DAY).reduce((t, r) => t + r.amountCents, 0);
  const economics: ScorecardInput["economics"] = snap && counts
    ? { payingCustomers: Number(se.payingCustomers ?? 0), mrrCents: typeof obj(se.mrrCents).cents === "number" ? obj(se.mrrCents).cents : null, mrrConfidence: obj(se.mrrCents).confidence ?? "insufficient", signups30d: counts.signups30d, freePacks30d: counts.first30d, unlocksTotal: counts.unlocks, replies30d: replies, netRevenueCents30d: pay30 - ref30 }
    : null;
  const lastWeek = x.scoreboardWeeks?.find((w) => w.week === weeks[weeks.length - 1]!.start.slice(0, 10)) ?? null;
  const baseline: BaselineRecord | null = baselineRow ? (obj(baselineRow.props) as BaselineRecord) : null;
  return {
    now, periods, baseline: baseline && baseline.period && baseline.metrics ? baseline : null, cohorts, infraMonthlyCents: eco?.infraMonthlyCents ?? 0, days, economics,
    stageLabel: typeof obj(sp.stage).label === "string" ? obj(sp.stage).label : null, revenueSnapshotDay: typeof sp.day === "string" ? sp.day : null,
    constraints: (Array.isArray(sp.constraints) ? sp.constraints : []).slice(0, 3).map((c: any) => ({ key: String(c.key), label: String(c.label), confidence: String(c.confidence), evidence: String(c.evidence ?? "") })),
    first10: x.first10 ?? { verified: 0, target: 10, excluded: 0 },
    scoreboardWeek: lastWeek ? { week: lastWeek.week, signupTotal: lastWeek.signupTotal, paymentTotal: lastWeek.paymentTotal, revenueCents: lastWeek.revenueCents, metaSignups: lastWeek.signups.meta ?? 0, metaPayments: lastWeek.payments.meta ?? 0 } : null,
    ledger: await soft(() => loadGrowthLedger(db, now), []),
    selfAds: (() => { const mandate = foldSelfMandate(mandateRows); return { mandate, cap: effectiveSelfAdCap(mandate) }; })(),
  };
}
