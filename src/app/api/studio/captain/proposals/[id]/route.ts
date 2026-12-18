import { NextResponse } from "next/server";
import { adsErrorResponse } from "@/lib/ads/workspace";
import { getProposal, requireCaptainOwner } from "@/lib/captain/server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** One Captain proposal with its live status. Owner cookie only (Bearer refused). */
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const access = await requireCaptainOwner();
    return NextResponse.json(await getProposal(access, (await params).id), { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
