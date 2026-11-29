import { NextRequest, NextResponse } from "next/server";
import { reviewToolSignupHref } from "@/lib/growth/review-video-tool";
import { loadToolJob } from "@/lib/growth/review-video-tool-server";

export const dynamic = "force-dynamic";

/** Poll: rendering | ready | failed, plus what the page shows (token-checked). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const t = request.nextUrl.searchParams.get("t");
  const job = await loadToolJob(id, t);
  if (!job) return NextResponse.json({ error: "Not found" }, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  const q = `t=${encodeURIComponent(t ?? "")}`;
  const p = job.payload;
  return NextResponse.json(
    {
      status: job.status,
      businessName: p.businessName,
      reviewerName: p.reviewerName,
      quote: p.quote,
      pasted: p.pasted === true,
      domain: p.domain,
      previewUrl: job.status === "ready" ? `/api/tools/review-video/${id}/preview?${q}` : null,
      downloadUrl: job.status === "ready" ? `/api/tools/review-video/${id}/download?${q}` : null,
      signupHref: reviewToolSignupHref(`https://${p.domain}/`),
    },
    { headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" } },
  );
}
