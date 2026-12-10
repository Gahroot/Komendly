import { NextRequest, NextResponse } from "next/server";
import { clientIp } from "@/lib/growth/freebies";
import { requestFreeAudit } from "@/lib/growth/free-audit-server";
import { FIRST_TOUCH_COOKIE, parseFirstTouch } from "@/lib/analytics/first-touch";
import { appUrl } from "@/lib/ads/billing-stripe";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Public (no sign-up, no card) free account audit: { website, facebook?, email } -> { token }; the report is at /free-audit/report/<token>. */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { website?: unknown; facebook?: unknown; email?: unknown };
  try {
    const r = await requestFreeAudit(body, { ip: clientIp(request.headers), base: appUrl(), firstTouch: parseFirstTouch(request.cookies.get(FIRST_TOUCH_COOKIE)?.value) });
    return r.ok ? NextResponse.json({ token: r.token }) : NextResponse.json({ error: r.error }, { status: r.status });
  } catch (e) {
    console.error("[free-audit] request failed", e);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
