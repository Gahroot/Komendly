// Daily "Ozzy's business of the day" pick (Vercel Cron). Bearer CRON_SECRET. Only opted-in showcases; flag creative_publish.
import { NextResponse } from "next/server";
import { runBusinessOfTheDay } from "@/lib/growth/creative-hubs-server";
import { isAuthorizedCron } from "@/lib/ops/security/cron-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ result: await runBusinessOfTheDay() });
}
