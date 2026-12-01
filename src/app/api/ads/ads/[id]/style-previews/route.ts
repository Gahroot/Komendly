import { NextResponse } from "next/server";
import { assertEntitled, assertLiveEditable, ensureStylePreviews, requireAdMember, stylePreviewsView } from "@/lib/ads/edit-server";
import { adsErrorResponse } from "@/lib/ads/workspace";

const NO_STORE = { headers: { "Cache-Control": "no-store" } } as const;

/** Where the style previews of this ad stand (members who can edit only). Never queues anything. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { workspace, ad } = await requireAdMember(id);
    assertLiveEditable(ad);
    await assertEntitled(workspace.id);
    return NextResponse.json(await stylePreviewsView(ad), NO_STORE);
  } catch (error) {
    return adsErrorResponse(error);
  }
}

/**
 * Ask for the previews: ready ones come back at once, otherwise the engine job `style_previews` is queued (one at a time per ad)
 * and `pending` comes back; call again to follow it. A free render on our side, no AI, nothing about the ad changes.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { user, workspace, ad } = await requireAdMember(id);
    assertLiveEditable(ad);
    await assertEntitled(workspace.id);
    return NextResponse.json(await ensureStylePreviews({ ad, userId: user.id }), NO_STORE);
  } catch (error) {
    return adsErrorResponse(error);
  }
}
