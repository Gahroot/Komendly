// Runs the daily komendly_scorecard: load facts -> build -> record ONE komendly_scorecard event per UTC day (idempotent), record the
// baseline once, settle growth_action outcomes whose windows elapsed. Writes only AdsEvent rows. Sends nothing, spends nothing.
// Called by /api/cron/komendly-scorecard and scripts/komendly-scorecard.ts. Prisma-bound, so not copied into engine/kly.
import { prisma } from "@/lib/prisma";
import { loadFirst10Progress } from "@/lib/exec/first10";
import { settleGrowthActions } from "@/lib/exec/growth-action";
import { loadEntryCohorts } from "./acquisition";
import { loadPackReport } from "./pack-outcomes-server";
import { completedWork } from "./execution";
import { EXP_EVENTS } from "@/lib/revenue/experiments";
import { loadScoreboard } from "@/lib/ads/scoreboard-queries";
import { loadScorecardInput } from "./scorecard-load";
import { BASELINE_EVENT, SCORECARD_EVENT, baselineFrom, buildScorecard, type Scorecard } from "./scorecard";

export const SCORECARD_FLAG = "sys_komendly_scorecard";
/* eslint-disable @typescript-eslint/no-explicit-any */
const db = prisma as any;

export async function buildLiveScorecard(now = new Date()): Promise<Scorecard> {
  const [board, first10] = await Promise.all([
    loadScoreboard(4, now).catch(() => null),
    loadFirst10Progress(db).catch(() => null),
  ]);
  const input = await loadScorecardInput(db, now, {
    scoreboardWeeks: board ? board.weeks.map((w: any) => ({ week: w.week, signupTotal: w.signupTotal, paymentTotal: w.paymentTotal, revenueCents: w.revenueCents, signups: w.signups, payments: w.payments })) : null,
    first10: first10 ? { verified: first10.verified, target: first10.target, excluded: first10.excluded.length } : null,
  });
  const scorecard = buildScorecard(input);
  if (first10) {
    const sources = await loadEntryCohorts(prisma, first10.customers, now).catch(() => null);
    if (sources) scorecard.acquisition = sources;
  }
  const packTest = await loadPackReport(prisma, now).catch(() => null);
  if (packTest) {
    scorecard.packTest = packTest;
    scorecard.briefLine += ` Pack unlocks within 7 days: ${packTest.counts.map(c=>`${c.variantId} ${c.conversions}/${c.exposures}`).join(", ")} (${packTest.stop ? "paused" : packTest.verdict}).`;
  } else scorecard.briefLine += " Pack data unavailable; preview test paused.";
  return scorecard;
}

export async function runScorecard(now = new Date(), opts: { apply: boolean } = { apply: true }): Promise<{ scorecard: Scorecard; recorded: boolean; baselineRecorded: boolean; settled: number }> {
  const scorecard = await buildLiveScorecard(now);
  if (!opts.apply) return { scorecard, recorded: false, baselineRecorded: false, settled: 0 };
  const dayStart = new Date(`${scorecard.day}T00:00:00.000Z`);
  const dup = await prisma.adsEvent.findFirst({ where: { name: SCORECARD_EVENT, createdAt: { gte: dayStart }, props: { path: ["day"], equals: scorecard.day } }, select: { id: true } });
  let recorded = false;
  if (!dup) { await prisma.adsEvent.create({ data: { name: SCORECARD_EVENT, props: scorecard as unknown as object } }); recorded = true; }
  let baselineRecorded = false;
  const hasBaseline = await prisma.adsEvent.findFirst({ where: { name: BASELINE_EVENT }, select: { id: true } });
  const base = baselineFrom(scorecard);
  if (!hasBaseline && base) { await prisma.adsEvent.create({ data: { name: BASELINE_EVENT, props: base as unknown as object } }); baselineRecorded = true; }
  const { settled } = await settleGrowthActions(db, now, (m) => scorecard.currentMetrics[m] ?? null, async (row) => {
    if (!row.refKey) return false;
    if (row.refKey.startsWith("obj-")) {
      // Approval, progress and a queued checkpoint do not prove that the experiment ran.
      const receipts = await prisma.adsEvent.findMany({ where: {
        name: "exec_dispatch", createdAt: { gte: new Date(row.recordedAt), lte: now },
        AND: [{ props: { path: ["objectiveId"], equals: row.refKey } }, { props: { path: ["type"], equals: "start_experiment" } }],
      }, select: { name: true, props: true, createdAt: true } });
      return completedWork(receipts).size > 0;
    }
    return !!(await prisma.adsEvent.findFirst({ where: { name: EXP_EVENTS.defined, props: { path: ["def", "key"], equals: row.refKey } }, select: { id: true } }));
  });
  return { scorecard, recorded, baselineRecorded, settled };
}
