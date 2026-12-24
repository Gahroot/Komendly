// "Needs your OK" asks, every 6 hours (Vercel Cron, vercel.json). Bearer [REDACTED]
// For each workspace with published ads: read each ad's last 7 days from Meta and, for ads that spent real money with no result while
// the owner's other ads did bring results, write an ask the owner sees in the app. It never pauses anything and never emails.
// Stops with AdsFeatureFlag meta_proposals_kill. Meta unreadable = no asks.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { withHomes } from "@/lib/ads/client-workspaces";
import { proposalsKilled, proposeForWorkspace, workspacesWithPublishedAds } from "@/lib/ads/running/approvals-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (await proposalsKilled()) return NextResponse.json({ ok: true, skipped: "killed" });
  const now = new Date();
  const started = Date.now();
  const acted: Array<Record<string, unknown>> = [];
  const ids = await workspacesWithPublishedAds();
  const rawWorkspaces = ids.length ? await prisma.adsWorkspace.findMany({ where: { id: { in: ids }, suspendedAt: null } }) : [];
  const workspaces = await withHomes(prisma, rawWorkspaces.map((workspace) => ({ workspace })));
  for (const { workspace: ws } of workspaces) {
    if (ws.suspendedAt) continue;
    if (Date.now() - started > 90_000) { acted.push({ workspaceId: ws.id, skipped: "out_of_time" }); continue; } // the next run picks it up
    try {
      const r = await proposeForWorkspace(ws, now);
      if (r.created) acted.push({ ...r });
    } catch (e) {
      console.error("[meta-proposals cron]", ws.id, e);
      acted.push({ workspaceId: ws.id, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return NextResponse.json({ ok: true, workspaces: workspaces.length, acted });
}
