// Ops agent money executor: Vercel Cron every 10 min. Executes the engine agent's refund/goodwill requests after
// re-checking every policy gate (src/lib/ops/agent/executor-server.ts). Flag ops_agent OFF = nothing runs.
import { NextResponse } from "next/server";
import { opsExecutorTick } from "@/lib/ops/agent/executor-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET; // read inside the function (serverless)
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json(await opsExecutorTick());
}
