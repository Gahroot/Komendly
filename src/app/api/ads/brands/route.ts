import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { brandSummary } from "@/lib/ads/brand-view";
import { lastReadByBrand } from "@/lib/ads/brand-refresh-server";
import { adsErrorResponse, getOrCreateWorkspace, requireUser } from "@/lib/ads/workspace";

export async function GET() {
  try {
    const workspace = await getOrCreateWorkspace(await requireUser());
    const brands = await prisma.brandProfile.findMany({ where: { workspaceId: workspace.id, NOT: { runs: { some: {}, every: { kind: { in: ["gift", "nurture"] } } } } }, orderBy: { updatedAt: "desc" } });
    const read = await lastReadByBrand(workspace.id, brands.map((b) => b.id));
    return NextResponse.json({ brands: brands.map((b) => brandSummary(b, read.get(b.id) ?? null)) });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
