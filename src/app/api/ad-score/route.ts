import { NextRequest, NextResponse } from "next/server";
import { adScoreEnabled, scoreAndRewrite } from "@/lib/growth/ad-score-server";
import { clientIp, freebieMessage } from "@/lib/growth/freebies";

export const dynamic = "force-dynamic";
// Waits for the AI gateway rewrite (up to 40 s).
export const maxDuration = 60;

/** Public (no sign-up) ad score: { headline?, text, cta? } -> { score, rewrite, rewriteScore }. 3 per IP per day. */
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  if (!(await adScoreEnabled())) return NextResponse.json({ error: freebieMessage("ad-score", "off"), off: true }, { status: 503 });
  try {
    const r = await scoreAndRewrite(body, clientIp(request.headers));
    if (!r.ok) return NextResponse.json({ error: r.error, limited: r.limited ?? false }, { status: r.status });
    return NextResponse.json({ score: r.score, rewrite: r.rewrite, rewriteScore: r.rewriteScore }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    console.error("[ad-score] failed", e);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
