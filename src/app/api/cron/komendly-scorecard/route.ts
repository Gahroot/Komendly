// Daily komendly_scorecard (Vercel Cron, vercel.json). Bearer CRON_SECRET. Flag-gated: AdsFeatureFlag `sys_komendly_scorecard` (missing = OFF).
// Records one rollup event + the one-time baseline and settles growth_action outcomes. Sends nothing, spends nothing.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordSystemRun } from "@/lib/growth/systems";
import { SCORECARD_FLAG, runScorecard } from "@/lib/ops/self/scorecard-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const flag = await prisma.adsFeatureFlag.findUnique({ where: { key: SCORECARD_FLAG } });
  if (!flag?.enabled) return NextResponse.json({ skipped: `flag ${SCORECARD_FLAG} is off` });
  const now = new Date();
  try {
    const r = await runScorecard(now, { apply: true });
    await recordSystemRun(prisma, "komendly_scorecard", { ok: true, outputs: r.recorded ? 1 : 0 }, now);
    return NextResponse.json({ ok: true, day: r.scorecard.day, recorded: r.recorded, baselineRecorded: r.baselineRecorded, settled: r.settled, line: r.scorecard.briefLine });
  } catch (e) {
    await recordSystemRun(prisma, "komendly_scorecard", { ok: false, outputs: 0, error: e instanceof Error ? e.message : "failed" }, now);
    return NextResponse.json({ ok: false, error: "scorecard failed" }, { status: 500 });
  }
}
