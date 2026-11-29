import { NextRequest, NextResponse } from "next/server";
import { REVIEW_TOOL_COOKIE, REVIEW_TOOL_COOKIE_MAX_AGE, REVIEW_TOOL_MESSAGES, ReviewToolRequestSchema } from "@/lib/growth/review-video-tool";
import { startReviewVideo } from "@/lib/growth/review-video-tool-server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Public (no sign-up) /tools/review-video-ad: { url, review?, firstName?, confirmReal? } -> { jobId, token }.
 * Finds a real review on the visitor's own site (or uses the one they pasted) and queues ONE $0 review_quote_video job.
 * Errors: { code, error } with a plain message; code "none"/"unreadable" means "show the paste box".
 */
export async function POST(request: NextRequest) {
  const parsed = ReviewToolRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ code: "bad_url", error: REVIEW_TOOL_MESSAGES.bad_url }, { status: 400 });
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
  try {
    const r = await startReviewVideo(parsed.data, ip);
    if (!r.ok) return NextResponse.json({ code: r.code, error: r.error ?? REVIEW_TOOL_MESSAGES[r.code] }, { status: r.status });
    const res = NextResponse.json({ jobId: r.jobId, token: r.token, website: r.website, found: r.found });
    // Sign-up links this video to the new workspace (src/app/api/ads/auth/signup).
    res.cookies.set(REVIEW_TOOL_COOKIE, `${r.jobId}.${r.token}`, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: REVIEW_TOOL_COOKIE_MAX_AGE });
    return res;
  } catch (e) {
    console.error("[review-tool] start failed", e);
    return NextResponse.json({ code: "error", error: REVIEW_TOOL_MESSAGES.error }, { status: 500 });
  }
}
