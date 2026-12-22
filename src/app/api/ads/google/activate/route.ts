import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireGoogleAccess } from "@/lib/ads/google/access";
import { enqueueGoogleActivate } from "@/lib/ads/google/activate-request";
import { requireGoogleConnection } from "@/lib/ads/google/connection";
import { AdsHttpError, adsErrorResponse, requireWorkspaceMember } from "@/lib/ads/workspace";

const Body = z.object({ publishId: z.string().min(1), action: z.enum(["enable", "pause"]) });

/** "Start my ads" (spends money once it runs) or Pause, for a campaign Komendly created. */
export async function POST(request: Request) {
  try {
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AdsHttpError(400, "invalid", "Please try again.");
    const row = await prisma.googlePublish.findUnique({ where: { id: parsed.data.publishId } });
    if (!row) throw new AdsHttpError(404, "not_found", "We didn't create that campaign.");
    const { user, workspace } = await requireWorkspaceMember({ workspaceId: row.workspaceId });
    await requireGoogleAccess(workspace);
    const { jobId } = await enqueueGoogleActivate(row, await requireGoogleConnection(workspace.id), { action: parsed.data.action, userId: user.id });
    return NextResponse.json({ jobId }, { status: 202 });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
