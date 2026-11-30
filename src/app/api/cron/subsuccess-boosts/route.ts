// Subscriber Success boosts: Vercel Cron every 10 min. Grants the engine's boost requests (re-checked, once) unless
// SUBSCRIBER_SUCCESS_DRY is not "0", and sweeps the unused remainder of expired boosts (src/lib/ads/subsuccess/boost-server.ts).
import { NextResponse } from "next/server";
import { subsuccessBoostTick } from "@/lib/ads/subsuccess/boost-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET; // read inside the function (serverless)
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json(await subsuccessBoostTick());
}
