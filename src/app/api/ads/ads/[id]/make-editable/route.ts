import { NextResponse } from "next/server";
import { assertConvertible, assertMakeEditableOn, enqueueConvert, makeEditableEnabled } from "@/lib/ads/convert-server";
import { assertEntitled, requireAdMember } from "@/lib/ads/edit-server";
import { adsErrorResponse } from "@/lib/ads/workspace";

/**
 * "Make this ad editable": turns an AI-drawn flat ad into one whose words are live text, so the normal editor works on it.
 * Queues the engine job `convert_flat` and returns at once; the card polls GET .../convert-jobs/[jobId]. Behind the
 * `make_editable` flag (off = 404 "not available"). Paid editing only (same rule as the editor); costs the customer no credits.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { user, workspace, ad } = await requireAdMember(id);
    await assertMakeEditableOn();
    const access = await assertEntitled(workspace.id);
    assertConvertible(ad);
    const queued = await enqueueConvert({ ad, userId: user.id, access });
    return NextResponse.json(queued);
  } catch (error) {
    return adsErrorResponse(error);
  }
}

/** Does this signed-in member get the "Make this ad editable" card? `{ available }` is false while the flag is off. The card hides itself on false. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { ad } = await requireAdMember(id);
    let available = false;
    if (await makeEditableEnabled()) {
      try { assertConvertible(ad); available = true; } catch { available = false; }
    }
    return NextResponse.json({ available }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
