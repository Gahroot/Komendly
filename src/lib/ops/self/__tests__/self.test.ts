/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest";
import { classifyIntervention, recordOwnerIntervention } from "../../qa/owner-intervention";
import { MIN_CYCLES_FOR_CLAIM, buildScorecard, completedDays, completedWeeks, periodMetrics, retentionFor, unattendedFrom, type PeriodFacts, type ScorecardInput } from "../scorecard";
import { MAX_PROPOSALS, deterministicProposals, mergeAi, proposalViolations, toObjectiveSpec } from "../review";

const now = new Date("2026-12-10T12:00:00Z"); // Thursday
const period = (o: Partial<PeriodFacts> = {}): PeriodFacts => ({ label: "w", start: "2026-11-30T00:00:00.000Z", end: "2026-12-07T00:00:00.000Z", signups: 10, paidSignups: 0, firstPurchases: 2, paidFirstPurchases: 0, grossRevenueCents: 1800, recurringRevenueCents: 0, refundCents: 0, refundCount: 0, paymentCount: 2, generationCostCents: 200, metaSpendCents: 0, metaSpendRows: 0, interventions: { total: 0, exceptional: 0, routine: 0, minutes: 0, minutesDefaulted: 0 }, ...o });

describe("owner intervention classification", () => {
  it("routine vs exceptional; unknown counts as exceptional", () => {
    expect(classifyIntervention("manual_reply_handled")).toBe("routine");
    expect(classifyIntervention("flag_enable")).toBe("routine");
    expect(classifyIntervention("manual_refund")).toBe("exceptional");
    expect(classifyIntervention("flag_disable")).toBe("exceptional");
    expect(classifyIntervention("something_new")).toBe("exceptional");
  });
  it("stores class and minutes, scrubs emails, never throws", async () => {
    const rows: any[] = [];
    await recordOwnerIntervention({ adsEvent: { create: async (a: any) => { rows.push(a.data); return {}; } } }, "Manual Refund", "refund for a@b.com", { minutes: 12 });
    expect(rows[0].props).toMatchObject({ kind: "manual_refund", class: "exceptional", minutes: 12, note: "refund for [email]" });
    await expect(recordOwnerIntervention({ adsEvent: { create: async () => { throw new Error("db"); } } }, "x", "y")).resolves.toBeUndefined();
  });
});

describe("scorecard periods", () => {
  it("uses completed Mon-Sun weeks only (current week excluded)", () => {
    const w = completedWeeks(now, 2);
    expect(w.map((x) => x.start.slice(0, 10))).toEqual(["2026-11-23", "2026-11-30"]);
    expect(w[1]!.end.slice(0, 10)).toBe("2026-12-07");
    expect(completedDays(now, 3)).toEqual(["2026-12-07", "2026-12-08", "2026-12-09"]);
  });
  it("labels counts measured, margin estimated/insufficient, CAC insufficient without paid purchases", () => {
    const m = periodMetrics(period(), 0);
    expect(m.signups).toMatchObject({ value: 10, confidence: "measured" });
    expect(m.paid_cac_cents).toMatchObject({ value: null, confidence: "insufficient" });
    expect(m.gross_margin_pct!.confidence).not.toBe("measured"); // infra constant unset
    expect(periodMetrics(period({ generationCostCents: null }), 0).gross_margin_pct!.value).toBeNull();
    expect(m.paid_spend_cents!.value).toBeNull();
    expect(m.labor_minutes!.value).toBeNull();
    const shared = periodMetrics(period({ paidFirstPurchases: 1, metaSpendRows: 2, metaSpendCents: 3000 }), 0);
    expect(shared.paid_cac_cents!.value).toBeNull();
    expect(shared.paid_spend_cents!.value).toBeNull();
  });
});

describe("retention is never fabricated", () => {
  const day = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString();
  it("no elapsed cohort = null with an explanation", () => {
    const r = retentionFor([{ workspaceId: "a", firstRecurringAt: day(10), churnedAt: null }], now);
    expect(r.every((x) => x.rate.value === null && x.rate.confidence === "insufficient")).toBe(true);
    expect(r[0]!.notYetElapsed).toBe(1);
  });
  it("counts only cohorts old enough", () => {
    const r = retentionFor([{ workspaceId: "a", firstRecurringAt: day(40), churnedAt: null }, { workspaceId: "b", firstRecurringAt: day(45), churnedAt: day(5) }, { workspaceId: "c", firstRecurringAt: day(3), churnedAt: null }], now);
    expect(r[0]).toMatchObject({ eligible: 2, retained: 2, notYetElapsed: 1 });
    expect(r[1]!.rate.value).toBeNull(); // day 60 not elapsed for anyone
  });
});

describe("unattended cycles", () => {
  it("counts only operating days with zero logged interventions; idle days are not cycles", () => {
    const u = unattendedFrom([{ day: "1", actions: 2, interventions: 0, exceptional: 0 }, { day: "2", actions: 0, interventions: 0, exceptional: 0 }, { day: "3", actions: 1, interventions: 2, exceptional: 0 }, { day: "4", actions: 3, interventions: 0, exceptional: 0 }]);
    expect(u).toMatchObject({ operatingCycles: 3, unattendedCycles: 2, attendedCycles: 1, idleDays: 1, currentStreak: 1, noExceptionCycles: 3 });
    expect(u.claim).toMatch(/not yet a claim/);
    expect(MIN_CYCLES_FOR_CLAIM).toBeGreaterThan(2);
  });
});

const baseInput = (o: Partial<ScorecardInput> = {}): ScorecardInput => ({ now, periods: [period({ label: "prev" }), period({ label: "last", signups: 14 })], baseline: null, cohorts: [], infraMonthlyCents: 0, days: [], economics: null, stageLabel: null, revenueSnapshotDay: null, constraints: [], first10: { verified: 0, target: 10, excluded: 0 }, scoreboardWeek: null, ledger: [], selfAds: { cap: { enabled: false, dailyCapCents: 0, reasons: ["closed"] }, mandate: null }, ...o });
describe("buildScorecard", () => {
  it("compares completed periods and a recorded baseline, with a one-line exec-brief summary", () => {
    const base = { recordedAt: "x", period: "base", metrics: periodMetrics(period({ signups: 5 }), 0) };
    const sc = buildScorecard(baseInput({ baseline: base }));
    const s = sc.comparison.find((c) => c.key === "signups")!;
    expect(s).toMatchObject({ vsPrevious: 4, vsBaseline: 9 });
    expect(sc.briefLine).toMatch(/^Komendly scorecard \(week last\)/);
    expect(sc.paidAcquisition.capCentsPerDay).toBe(0);
  });
  it("with no completed period says so instead of inventing numbers", () => {
    expect(buildScorecard(baseInput({ periods: [] })).briefLine).toMatch(/no completed period/);
  });
});

describe("weekly review guardrails", () => {
  const constraints = [{ key: "first_purchase", label: "First purchase", confidence: "estimated", evidence: "1/12 activated users bought" }, { key: "traffic", label: "Traffic", confidence: "measured", evidence: "40 visits in 90d" }, { key: "upsell", label: "Upsell", confidence: "insufficient", evidence: "0/0" }, { key: "activation", label: "Activation", confidence: "estimated", evidence: "x" }, { key: "delivery", label: "Delivery", confidence: "estimated", evidence: "y" }];
  it("proposes at most 3, each with a framework and zero spend, never auto-approved", () => {
    const ps = deterministicProposals({ week: "2026-W50", stageLabel: "first revenue", constraints, runningExperimentKeys: [], recentProposalKeys: [] });
    expect(ps.length).toBeLessThanOrEqual(MAX_PROPOSALS);
    expect(ps.length).toBe(3);
    for (const p of ps) { expect(proposalViolations(p)).toEqual([]); const s = toObjectiveSpec(p, "2026-W50"); expect(s.authority).toMatchObject({ spendCents: 0, reversible: true }); expect(s.authority.actions).not.toContain("spend"); expect(s.type).toBe("experiment"); }
  });
  it("skips already-proposed keys and falls back to hold-and-measure on thin evidence", () => {
    const first = deterministicProposals({ week: "2026-W50", stageLabel: null, constraints, runningExperimentKeys: [], recentProposalKeys: [] });
    const again = deterministicProposals({ week: "2026-W50", stageLabel: null, constraints, runningExperimentKeys: [], recentProposalKeys: first.map((p) => p.key) });
    expect(again.map((p) => p.constraintKey)).not.toContain(first[0]!.constraintKey);
    const thin = deterministicProposals({ week: "2026-W50", stageLabel: null, constraints: [{ key: "traffic", label: "Traffic", confidence: "insufficient", evidence: "no data" }], runningExperimentKeys: [], recentProposalKeys: [] });
    expect(thin[0]!.title).toMatch(/Hold and measure/);
  });
  it("rejects AI wording that spends, messages customers, reprices or touches code", () => {
    const [p] = deterministicProposals({ week: "2026-W50", stageLabel: null, constraints, runningExperimentKeys: [], recentProposalKeys: [] });
    for (const bad of ["Increase the Meta budget to $50/day", "Send an email to all customers", "Change the price of the unlock to $7", "Edit the code in src/app and deploy", "Offer a discount coupon"]) {
      expect(proposalViolations({ ...p!, change: bad }).length, bad).toBeGreaterThan(0);
      expect(mergeAi([p!], { proposals: [{ constraintKey: p!.constraintKey, title: "t", hypothesis: "a long enough hypothesis text", change: bad }] })[0]!.change).toBe(p!.change);
    }
    expect(mergeAi([p!], { proposals: [{ constraintKey: p!.constraintKey, title: "Shorter form", hypothesis: "Fewer inputs should raise finished packs because effort drops", change: "Run an A/B test of one fewer field" }] })[0]!.title).toBe("Shorter form");
    expect(mergeAi([p!], { proposals: [{ constraintKey: "invented", title: "x", hypothesis: "y", change: "z" }] })[0]).toEqual(p);
  });
});
