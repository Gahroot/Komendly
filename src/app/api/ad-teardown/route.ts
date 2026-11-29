import { NextRequest, NextResponse } from "next/server";
import { queueTeardown, teardownEnabled } from "@/lib/growth/ad-teardown-server";
import { clientIp, freebieMessage } from "@/lib/growth/freebies";

export const dynamic = "force-dynamic";

/** Public (no sign-up) competitor ad teardown: { competitor, city? } -> { token } (poll /api/ad-teardown/<token>). */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  if (!(await teardownEnabled())) return NextResponse.json({ error: freebieMessage("competitor-ad-teardown", "off"), off: true }, { status: 503 });
  try {
    const r = await queueTeardown(body, clientIp(request.headers));
    return r.ok ? NextResponse.json({ token: r.token }) : NextResponse.json({ error: r.error, limited: r.limited ?? false }, { status: r.status });
  } catch (e) {
    console.error("[ad-teardown] queue failed", e);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
