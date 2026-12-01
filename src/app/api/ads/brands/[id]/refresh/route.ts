import { NextResponse } from "next/server";
import { brandRefreshView, ensureBrandRefresh } from "@/lib/ads/brand-refresh-server";
import { prisma } from "@/lib/prisma";
import { adsErrorResponse, AdsHttpError, requireWorkspaceMember } from "@/lib/ads/workspace";

const NO_STORE = { headers: { "Cache-Control": "no-store" } } as const;
type Ctx = { params: Promise<{ id: string }> };

/** The brand, only if it belongs to the signed-in person's workspace (membership is read from the database, never the cookie). */
async function ownBrand(id: string) {
  const { user, workspace } = await requireWorkspaceMember({ brandProfileId: id });
  const brand = await prisma.brandProfile.findFirst({ where: { id, workspaceId: workspace.id }, select: { id: true, workspaceId: true } });
  if (!brand) throw new AdsHttpError(404, "not_found", "Not found.");
  return { user, brand };
}

/** Where the latest "Update from my website" stands for this brand. Never queues anything. Any member of the workspace may ask. */
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const { brand } = await ownBrand(id);
    return NextResponse.json(await brandRefreshView(brand), NO_STORE);
  } catch (error) {
    return adsErrorResponse(error);
  }
}

/**
 * Update the saved info from the website: queues the engine job `brand_refresh` (one at a time per website) and answers `pending`;
 * call GET to follow it. Not an ad run: no ads, no credits. Free accounts may use it too (it is cheap), so there is no plan check.
 */
export async function POST(_request: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const { user, brand } = await ownBrand(id);
    return NextResponse.json(await ensureBrandRefresh({ brand, userId: user.id }), NO_STORE);
  } catch (error) {
    return adsErrorResponse(error);
  }
}
