import { NextResponse } from "next/server";
import { z } from "zod";
import { AdEditPatchSchema, EDIT_ERROR_TEXT } from "@/lib/ads/edit-contract";
import { assertEntitled, assertLiveEditable, enqueueEdit, isOwnImageKey, requireAdMember } from "@/lib/ads/edit-server";
import { adsErrorResponse, AdsHttpError } from "@/lib/ads/workspace";

const BodySchema = z.object({ patch: AdEditPatchSchema, baseEditId: z.string().trim().min(1).max(80).nullable().optional() }).strict();

/**
 * Change an ad's text, colours, layout or photo. Queues the engine job `edit_static` (a free re-render from the stored
 * layout spec, no AI) and returns at once: the panel polls GET .../edit-jobs/[jobId]. One edit at a time per ad.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { user, workspace, ad } = await requireAdMember(id);
    assertLiveEditable(ad);
    await assertEntitled(workspace.id);
    const parsed = BodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AdsHttpError(400, "invalid_input", "Check your changes and try again. Headline up to 90 characters, body up to 220, button up to 30.");
    const { patch, baseEditId } = parsed.data;
    if (typeof patch.imageKey === "string" && !isOwnImageKey(workspace.id, patch.imageKey)) {
      throw new AdsHttpError(400, "image_missing", EDIT_ERROR_TEXT.image_missing);
    }
    const queued = await enqueueEdit({ ad, userId: user.id, body: { patch, baseEditId } });
    return NextResponse.json(queued);
  } catch (error) {
    return adsErrorResponse(error);
  }
}
