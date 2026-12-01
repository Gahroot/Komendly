import { NextResponse } from "next/server";
import { editIdsOf } from "@/lib/ads/edit-view";
import { assertEntitled, assertLiveEditable, enqueueEdit, requireAdMember } from "@/lib/ads/edit-server";
import { adsErrorResponse, AdsHttpError } from "@/lib/ads/workspace";

/** Undo the newest edit of an ad (the engine restores what that edit saved). Same checks and one-at-a-time rule as the edit route. */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { user, workspace, ad } = await requireAdMember(id);
    assertLiveEditable(ad);
    await assertEntitled(workspace.id);
    if (editIdsOf(ad.visualBrief).length === 0) throw new AdsHttpError(409, "nothing_to_undo", "There's no change to undo on this ad.");
    const queued = await enqueueEdit({ ad, userId: user.id, body: { undo: true } });
    return NextResponse.json(queued);
  } catch (error) {
    return adsErrorResponse(error);
  }
}
