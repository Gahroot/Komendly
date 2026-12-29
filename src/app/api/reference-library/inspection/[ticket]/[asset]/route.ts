import { AdsHttpError, adsErrorResponse } from "@/lib/ads/workspace";
import { readReferenceInspection } from "@/lib/reference-library/inspection-server";

export async function GET(_request: Request, { params }: { params: Promise<{ ticket: string; asset: string }> }) {
  try {
    const { ticket, asset } = await params;
    const audio = asset === "audio";
    const ts = !audio && /^\d{1,7}$/.test(asset) ? Number(asset) : null;
    if (!audio && ts === null) throw new AdsHttpError(404, "asset_not_found", "This media is no longer available.");
    const status = await readReferenceInspection(ticket, audio ? { audio: true } : { frameTimestampMs: ts! });
    const bytes = audio ? status.audio : status.frames[0]?.jpeg;
    if (!bytes) throw new AdsHttpError(404, "asset_not_found", "This media is no longer available.");
    return new Response(new Uint8Array(bytes), { headers: { "Content-Type": audio ? "audio/mpeg" : "image/jpeg", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (error) { return adsErrorResponse(error); }
}
