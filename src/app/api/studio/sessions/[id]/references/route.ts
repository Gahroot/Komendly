import { NextResponse } from "next/server";
import { AdsHttpError, adsErrorResponse } from "@/lib/ads/workspace";
import { runStudioResearch } from "@/lib/studio/research-server";

export const maxDuration = 60;

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    // Only JSON requests: don't let a cross-origin form create inspection or planning work.
    if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      throw new AdsHttpError(415, "reference_json_required", "Send reference requests as JSON.");
    }
    const result = await runStudioResearch((await params).id, await request.json().catch(() => null));
    return NextResponse.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return adsErrorResponse(error); }
}
