// Weekly "Ozzy for Komendly" review (Vercel Cron, vercel.json). Bearer CRON_SECRET. Flag-gated: `sys_komendly_self_review` (missing = OFF).
// Proposes at most 3 zero-spend experiments as exec_objective (needs_owner) + growth_action rows. Never spends, messages, reprices or edits code.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recordSystemRun } from "@/lib/growth/systems";
import { SELF_REVIEW_FLAG, runSelfReview } from "@/lib/ops/self/review-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const flag = await prisma.adsFeatureFlag.findUnique({ where: { key: SELF_REVIEW_FLAG } });
  if (!flag?.enabled) return NextResponse.json({ skipped: `flag ${SELF_REVIEW_FLAG} is off` });
  const now = new Date();
  try {
    const r = await runSelfReview(now, { apply: true, useAi: true });
    await recordSystemRun(prisma, "komendly_self_review", { ok: true, outputs: r.recorded }, now);
    return NextResponse.json({ ok: true, week: r.week, recorded: r.recorded, source: r.source, skipped: "skipped" in r ? r.skipped : undefined });
  } catch (e) {
    await recordSystemRun(prisma, "komendly_self_review", { ok: false, outputs: 0, error: e instanceof Error ? e.message : "failed" }, now);
    return NextResponse.json({ ok: false, error: "review failed" }, { status: 500 });
  }
}
