import { AdsHttpError, adsErrorResponse } from "@/lib/ads/workspace";
import { planInput } from "@/lib/reference-library/contracts";
import { planFromReferences } from "@/lib/reference-library/plan-server";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    if (request.headers.get("sec-fetch-site") === "cross-site" || !request.headers.get("content-type")?.startsWith("application/json")) throw new AdsHttpError(403, "same_origin_required", "Request a plan from Komendly.");
    const parsed = planInput.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AdsHttpError(400, "invalid_reference_plan", "Add a brief, a target runtime and one to three references.");
    return Response.json(await planFromReferences(parsed.data), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return adsErrorResponse(error); }
}
