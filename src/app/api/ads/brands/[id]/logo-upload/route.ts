// Step 1 of "Add your logo": checks the file the browser will send and hands back a one-time upload address (the file goes straight to storage).
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { startLogoUpload } from "@/lib/ads/brand-logo-server";
import { adsErrorResponse, AdsHttpError, requireWorkspaceMember } from "@/lib/ads/workspace";

export const dynamic = "force-dynamic";

const Body = z.object({ bytes: z.number().int().positive(), type: z.string().max(60) });

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { workspace } = await requireWorkspaceMember({ brandProfileId: id });
    const body = Body.safeParse(await request.json().catch(() => null));
    if (!body.success) throw new AdsHttpError(400, "invalid_input", "Something went wrong with the picture. Please try again.");
    return NextResponse.json(await startLogoUpload({ workspaceId: workspace.id, brandId: id, ...body.data }));
  } catch (error) {
    return adsErrorResponse(error);
  }
}
