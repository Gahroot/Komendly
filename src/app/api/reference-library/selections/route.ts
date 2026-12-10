import { AdsHttpError, adsErrorResponse } from "@/lib/ads/workspace";
import { saveInput, savedIdInput } from "@/lib/reference-library/research";
import { removeReferenceMoment, saveReferenceMoment, savedReferenceMoments } from "@/lib/reference-library/selections-server";

const headers = { "Cache-Control": "private, no-store" };
const body = async (request: Request) => {
  if (request.headers.get("sec-fetch-site") === "cross-site" || !request.headers.get("content-type")?.startsWith("application/json")) throw new AdsHttpError(403, "same_origin_required", "Open your saved moments from Komendly.");
  return request.json().catch(() => null);
};
export async function GET() {
  try { return Response.json({ items: await savedReferenceMoments() }, { headers }); }
  catch (error) { return adsErrorResponse(error); }
}
export async function POST(request: Request) {
  try {
    const parsed = saveInput.safeParse(await body(request));
    if (!parsed.success) throw new AdsHttpError(400, "invalid_moment", "Choose a valid reference moment.");
    return Response.json(await saveReferenceMoment(parsed.data), { headers });
  } catch (error) { return adsErrorResponse(error); }
}
export async function DELETE(request: Request) {
  try {
    const parsed = savedIdInput.safeParse(await body(request));
    if (!parsed.success) throw new AdsHttpError(400, "invalid_selection", "Choose a saved moment.");
    return Response.json(await removeReferenceMoment(parsed.data), { headers });
  } catch (error) { return adsErrorResponse(error); }
}
