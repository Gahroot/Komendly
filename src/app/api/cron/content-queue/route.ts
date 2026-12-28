// Vercel Cron (content-queue). Bearer CRON_SECRET; the system itself is flag-gated (default OFF) inside runContentQueue.
import { NextResponse } from "next/server";
import { runContentQueue } from "@/lib/growth/content-queue-server";
import { isAuthorizedCron } from "@/lib/ops/security/cron-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ result: await runContentQueue() });
}
