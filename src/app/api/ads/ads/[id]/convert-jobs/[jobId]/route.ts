import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { CONVERT_JOB_TYPE } from "@/lib/ads/convert-contract";
import { convertStatusView } from "@/lib/ads/convert-server";
import { requireAdMember } from "@/lib/ads/edit-server";
import { adsErrorResponse, AdsHttpError } from "@/lib/ads/workspace";

/** Poll one "make editable" job of this ad (members of its workspace only). Not behind the flag: a job that already started can always be followed. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string; jobId: string }> }) {
  try {
    const { id, jobId } = await params;
    const { ad } = await requireAdMember(id);
    const job = await prisma.adJob.findFirst({
      where: { id: jobId, adId: ad.id, workspaceId: ad.workspaceId, type: CONVERT_JOB_TYPE },
      select: { status: true, attempts: true, maxAttempts: true, result: true },
    });
    if (!job) throw new AdsHttpError(404, "not_found", "Not found.");
    return NextResponse.json(convertStatusView(job), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
