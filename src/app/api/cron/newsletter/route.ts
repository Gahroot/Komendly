// Vercel Cron (Ozzy's Ad Report, Thu 14:00 UTC). Bearer CRON_SECRET; flag sys_newsletter (default OFF) is checked inside runNewsletter.
import { NextResponse } from "next/server";
import { runNewsletter } from "@/lib/growth/newsletter-server";
import { isAuthorizedCron } from "@/lib/ops/security/cron-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ result: await runNewsletter() });
}
