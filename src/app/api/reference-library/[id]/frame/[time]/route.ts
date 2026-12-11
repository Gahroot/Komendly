import { adsErrorResponse } from "@/lib/ads/workspace";
import { getReferenceFrame } from "@/lib/reference-library/catalog-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string; time: string }> }) {
  try {
    const { id, time } = await params;
    const jpeg = await getReferenceFrame(id, /^\d{1,7}$/.test(time) ? Number(time) : NaN);
    return new Response(new Uint8Array(jpeg), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (error) { return adsErrorResponse(error); }
}
