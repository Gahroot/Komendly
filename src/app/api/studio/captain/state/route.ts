import { NextResponse } from "next/server";
import { adsErrorResponse } from "@/lib/ads/workspace";
import { getCaptainState, requireCaptainOwner } from "@/lib/captain/server";

export const dynamic = "force-dynamic";
const headers = { "cache-control": "private, no-store" };

/** Captain Ozzy chat header: objective, limits, memory, pending proposals, "while you were away". Owner cookie only (Bearer refused). */
export async function GET() {
  try {
    return NextResponse.json(await getCaptainState(await requireCaptainOwner()), { headers });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
