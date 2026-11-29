import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { presignGet } from "@/lib/ads/storage";
import { getOrCreateWorkspace } from "@/lib/ads/workspace";
import { reviewToolSignupHref } from "@/lib/growth/review-video-tool";
import { claimToolVideo, loadToolJob } from "@/lib/growth/review-video-tool-server";
import { safeDownloadName } from "@/lib/ops/security/url-guard";

export const dynamic = "force-dynamic";

/**
 * Clean MP4 (full size, no corner mark): free account required. Signed out -> sign-up, which lands on the free 10-ad
 * pack start with their website filled in. Signed in -> the video joins their workspace (if nobody claimed it) and downloads.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const token = request.nextUrl.searchParams.get("t");
  const job = await loadToolJob(id, token);
  if (!job?.result || job.status !== "ready" || !token) return new NextResponse(null, { status: 404 });
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL(reviewToolSignupHref(`https://${job.payload.domain}/`), request.nextUrl.origin), 303);
  const workspace = await getOrCreateWorkspace(user);
  if (!(await claimToolVideo(id, token, workspace.id))) return new NextResponse(null, { status: 404 });
  const url = await presignGet(job.result.key, { seconds: 600, downloadName: safeDownloadName(`${job.payload.domain}-review-video.mp4`) });
  const res = NextResponse.redirect(url, 307);
  res.headers.set("Cache-Control", "private, no-store");
  res.headers.set("X-Robots-Tag", "noindex");
  return res;
}
