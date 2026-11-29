import { NextRequest, NextResponse } from "next/server";
import { rateLimit } from "@/lib/ads/abuse";
import { freeToolsEnabled } from "@/lib/growth/free-tools-server";
import { PREVIEW_ERRORS, PreviewBodyZ } from "@/lib/growth/organic/brand-preview";
import { clientIp, runBrandPreview, trackGeneratorUse } from "@/lib/growth/organic/brand-preview-server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const STATUS = { bad_input: 400, blocked: 400, unreadable: 422, slow: 504, rate_limited: 429, off: 503 } as const;

/**
 * Public (no sign-up) brand preview for the /tools generator pages: { tool, url | listing } -> brand colors, logo and
 * 3 ad drafts. { tool, beacon: true } only records free_tool_used (deterministic parts such as the 30-day plan).
 * Kill switch sys_free_tools; per-IP and global AI rate limits (AdsRateLimit).
 */
export async function POST(request: NextRequest) {
  const parsed = PreviewBodyZ.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, code: "bad_input", error: PREVIEW_ERRORS.bad_input }, { status: 400 });
  if (!(await freeToolsEnabled())) return NextResponse.json({ ok: false, code: "off", error: PREVIEW_ERRORS.off }, { status: 503 });
  const ip = clientIp(request.headers);
  if (parsed.data.beacon) {
    if (await rateLimit(`free_tool_beacon:${ip}`, 60, 3600).catch(() => false)) await trackGeneratorUse(parsed.data.tool, { outcome: "plan" });
    return NextResponse.json({ ok: true });
  }
  try {
    const r = await runBrandPreview(parsed.data, ip);
    return NextResponse.json(r, { status: r.ok ? 200 : STATUS[r.code] });
  } catch (e) {
    console.error("[brand-preview] failed", e);
    return NextResponse.json({ ok: false, code: "unreadable", error: PREVIEW_ERRORS.unreadable }, { status: 500 });
  }
}
