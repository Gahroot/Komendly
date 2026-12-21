// Vercel Cron (hourly at :15): giveaway emails after the draw (winner, everyone else) and the one reminder 24h before
// the runner-up offer ends. Bearer CRON_SECRET; AdsFeatureFlag giveaway_emails (default OFF) is checked inside.
import { NextResponse } from "next/server";
import { runGiveawayEmails } from "@/lib/ads/giveaway-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ result: await runGiveawayEmails() });
}
