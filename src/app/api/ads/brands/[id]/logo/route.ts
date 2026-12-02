import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { removeLogo, saveUploadedLogo } from "@/lib/ads/brand-logo-server";
import { presignGet } from "@/lib/ads/storage";
import { adsErrorResponse, AdsHttpError, requireWorkspaceMember } from "@/lib/ads/workspace";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { workspace } = await requireWorkspaceMember({ brandProfileId: id });
    const brand = await prisma.brandProfile.findFirstOrThrow({ where: { id, workspaceId: workspace.id }, select: { logoKey: true } });
    if (!brand.logoKey) throw new AdsHttpError(404, "not_found", "No logo.");
    return NextResponse.redirect(await presignGet(brand.logoKey, { seconds: 600 }), { status: 302, headers: { "Cache-Control": "private, max-age=300" } });
  } catch (error) {
    return adsErrorResponse(error);
  }
}

/** Step 2 of "Add your logo": the picture is in storage; check it and save it as this brand's logo. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { workspace } = await requireWorkspaceMember({ brandProfileId: id });
    const body = z.object({ key: z.string().max(300) }).safeParse(await request.json().catch(() => null));
    if (!body.success) throw new AdsHttpError(400, "invalid_input", "That picture didn't upload. Please try again.");
    await saveUploadedLogo({ workspaceId: workspace.id, brandId: id, key: body.data.key });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return adsErrorResponse(error);
  }
}

/** "Remove logo": ads use the business name instead. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { workspace } = await requireWorkspaceMember({ brandProfileId: id });
    await removeLogo({ workspaceId: workspace.id, brandId: id });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
