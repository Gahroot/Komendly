import { adsErrorResponse } from "@/lib/ads/workspace";
import { readStudioResearchMedia } from "@/lib/studio/research-server";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string; kind: string; target: string; asset: string }> }) {
  try {
    const { id, kind, target, asset } = await params;
    const { bytes, contentType } = await readStudioResearchMedia(id, kind, target, asset);
    return new Response(new Uint8Array(bytes), { headers: { "Content-Type": contentType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
  } catch (error) { return adsErrorResponse(error); }
}
