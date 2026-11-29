import { NextRequest, NextResponse } from "next/server";
import { auditEnabled, queueAudit } from "@/lib/growth/meta-ads-audit-server";
import { clientIp, freebieMessage } from "@/lib/growth/freebies";

export const dynamic = "force-dynamic";

/** Public (no sign-up) Meta ads audit: { url } -> { token } (poll /api/meta-ads-audit/<token>?trade=<slug>). */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as { url?: unknown };
  if (!(await auditEnabled())) return NextResponse.json({ error: freebieMessage("meta-ads-audit", "off"), off: true }, { status: 503 });
  try {
    const r = await queueAudit(body, clientIp(request.headers));
    return r.ok ? NextResponse.json({ token: r.token }) : NextResponse.json({ error: r.error, limited: r.limited ?? false }, { status: r.status });
  } catch (e) {
    console.error("[meta-ads-audit] queue failed", e);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
