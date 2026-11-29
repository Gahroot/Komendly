import { NextRequest, NextResponse } from "next/server";
import { presignGet } from "@/lib/ads/storage";
import { loadToolJob } from "@/lib/growth/review-video-tool-server";

export const dynamic = "force-dynamic";

/** Low-res preview with the komendly.com corner mark (no account needed): short presigned redirect. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const job = await loadToolJob(id, request.nextUrl.searchParams.get("t"));
  if (!job?.result || job.status !== "ready") return new NextResponse(null, { status: 404 });
  const res = NextResponse.redirect(await presignGet(job.result.previewKey, { seconds: 600 }), 307);
  res.headers.set("Cache-Control", "private, no-store");
  res.headers.set("X-Robots-Tag", "noindex");
  return res;
}
