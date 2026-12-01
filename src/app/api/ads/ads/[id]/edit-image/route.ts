import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/ads/abuse";
import { cleanEditImage } from "@/lib/ads/edit-image";
import { assertEntitled, assertLiveEditable, EDIT_UPLOAD_RATE, newEditId, requireAdMember } from "@/lib/ads/edit-server";
import { EDIT_IMAGE_LIMITS } from "@/lib/ads/edit-view";
import { putObject } from "@/lib/ads/storage";
import { adsErrorResponse, AdsHttpError } from "@/lib/ads/workspace";

export const runtime = "nodejs";

/**
 * Upload the customer's own photo for an ad edit (multipart field `file`). Only real JPEG/PNG/WebP, up to 8 MB, at least
 * 400 px on the short side; stored cleaned (no EXIF, longest side <= 2400 px) at ws/<workspaceId>/uploads/<id>.<ext>.
 * Returns {imageKey} to send as the edit's `imageKey`.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const { workspace, ad } = await requireAdMember(id);
    assertLiveEditable(ad);
    await assertEntitled(workspace.id);
    // Refuse an obviously oversized body before reading it (the file itself is re-checked below).
    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > EDIT_IMAGE_LIMITS.maxBytes + 256 * 1024) throw new AdsHttpError(413, "too_large", `That photo is too big. Keep it under ${EDIT_IMAGE_LIMITS.maxBytes / (1024 * 1024)} MB.`);
    if (!(await rateLimit(`ad_edit_upload:${workspace.id}`, EDIT_UPLOAD_RATE.limit, EDIT_UPLOAD_RATE.windowSeconds))) {
      throw new AdsHttpError(429, "rate_limited", "That's a lot of uploads in a short time. Try again in a little while.");
    }
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || typeof file === "string") throw new AdsHttpError(400, "no_file", "Choose a photo to upload.");
    if (file.size > EDIT_IMAGE_LIMITS.maxBytes) throw new AdsHttpError(413, "too_large", `That photo is too big. Keep it under ${EDIT_IMAGE_LIMITS.maxBytes / (1024 * 1024)} MB.`);
    const clean = await cleanEditImage(Buffer.from(await file.arrayBuffer()));
    const imageKey = `ws/${workspace.id}/uploads/${newEditId()}.${clean.ext}`;
    await putObject(imageKey, clean.bytes, clean.mime);
    return NextResponse.json({ imageKey });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
