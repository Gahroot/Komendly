// Monthly spend limits, every 5 minutes (Vercel Cron, vercel.json). Bearer CRON_SECRET.
// For each workspace with a limit: read this month's spend for the campaigns Komendly published, pause them at the limit, restart the
// ones that only stopped because of it. Stops everything with AdsFeatureFlag meta_limits_kill. Never acts when Meta can't be read.
import { NextResponse } from "next/server";
import { defaultEnforceDeps, workspacesWithLimit } from "@/lib/ads/running/db";
import { enforceWorkspaceLimit } from "@/lib/ads/running/enforce";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const now = new Date();
  const started = Date.now();
  const workspaceIds = await workspacesWithLimit();
  const results: Array<Record<string, unknown>> = [];
  let idx = 0;
  const runWorker = async () => {
    while (idx < workspaceIds.length) {
      const workspaceId = workspaceIds[idx++]!;
      if (Date.now() - started > 90_000) {
        results.push({ workspaceId, skipped: "out_of_time" });
        continue; // the next run picks it up
      }
      try {
        const r = await enforceWorkspaceLimit(workspaceId, defaultEnforceDeps, now);
        if (r.paused.length || r.resumed.length || r.failed.length || r.skipped === "needs_reconnect") results.push({ ...r });
      } catch (e) {
        console.error("[meta-limits cron]", workspaceId, e);
        results.push({ workspaceId, error: e instanceof Error ? e.message : String(e) });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(5, workspaceIds.length) }, runWorker));
  return NextResponse.json({ ok: true, acted: results });
}
