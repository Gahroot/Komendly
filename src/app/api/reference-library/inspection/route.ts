import { AdsHttpError, adsErrorResponse } from "@/lib/ads/workspace";
import { requestEvidence } from "@/lib/reference-library/contracts";
import { queueReferenceInspection } from "@/lib/reference-library/inspection-server";

export async function POST(request: Request) {
  try {
    // Accept only same-origin browser requests; the hosted MCP server calls the service directly.
    if (request.headers.get("sec-fetch-site") === "cross-site") throw new AdsHttpError(403, "same_origin_required", "Request media from Komendly.");
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new AdsHttpError(400, "invalid_range", "Send a JSON inspection range.");
    const body = await request.text();
    if (body.length > 2_000) throw new AdsHttpError(400, "invalid_range", "The inspection request is too large.");
    const parsed = requestEvidence.safeParse(JSON.parse(body || "null"));
    if (!parsed.success) throw new AdsHttpError(400, "invalid_range", "Use up to eight picture samples or a 0.1–12 second audio interval.");
    return Response.json(await queueReferenceInspection(parsed.data), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return adsErrorResponse(error instanceof SyntaxError ? new AdsHttpError(400, "invalid_json", "Send a JSON inspection range.") : error); }
}
