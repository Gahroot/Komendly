import { AdsHttpError, adsErrorResponse } from "@/lib/ads/workspace";
import { readReferenceInspection } from "@/lib/reference-library/inspection-server";

export async function GET(_request: Request, { params }: { params: Promise<{ ticket: string; asset: string }> }) {
  try {
    const { ticket, asset } = await params;
    const status = await readReferenceInspection(ticket, true);
    const audio = asset === "audio";
    const bytes = audio ? status.audio : /^\d{1,7}$/.test(asset) ? status.frames.find((x) => x.timestampMs === Number(asset))?.jpeg : null;
    if (!bytes) throw new AdsHttpError(404, "asset_not_found", "This media is no longer available.");
    return new Response(new Uint8Array(bytes), { headers: { "Content-Type": audio ? "audio/mpeg" : "image/jpeg", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (error) { return adsErrorResponse(error); }
}
