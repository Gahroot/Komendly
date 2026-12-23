import { NextResponse } from "next/server";
import { saveLinkPath } from "@/lib/ads/save-link-server";
import { adsErrorResponse, requireWorkspaceMember } from "@/lib/ads/workspace";

/** A signed 7-day link to this pack's downloads that works in a browser where the person isn't signed in. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    await requireWorkspaceMember({ runId: id });
    return NextResponse.json({ path: saveLinkPath(id) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
