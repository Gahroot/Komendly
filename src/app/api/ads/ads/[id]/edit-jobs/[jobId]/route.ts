import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { EDIT_JOB_TYPE } from "@/lib/ads/edit-contract";
import { adSnapshot, mapEditJob, requireAdMember } from "@/lib/ads/edit-server";
import type { EditJobStatusView } from "@/lib/ads/edit-view";
import { adsErrorResponse, AdsHttpError } from "@/lib/ads/workspace";

/** Poll one edit/undo job of this ad (members of its workspace only). The newest files come back once it is done. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; jobId: string }> }) {
  try {
    const { id, jobId } = await params;
    const { ad } = await requireAdMember(id);
    const job = await prisma.adJob.findFirst({
      where: { id: jobId, adId: ad.id, workspaceId: ad.workspaceId, type: EDIT_JOB_TYPE },
      select: { status: true, attempts: true, maxAttempts: true, result: true },
    });
    if (!job) throw new AdsHttpError(404, "not_found", "Not found.");
    const view: EditJobStatusView = mapEditJob(job);
    if (view.state === "done") {
      const fresh = await prisma.ad.findUnique({ where: { id: ad.id }, select: { headline: true, body: true, cta: true, visualBrief: true, assets: { select: { id: true, ratio: true, mime: true, width: true, height: true } } } });
      if (fresh) view.ad = adSnapshot(fresh);
    }
    return NextResponse.json(view, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
