import { adsErrorResponse } from "@/lib/ads/workspace";
import { readReferenceInspection } from "@/lib/reference-library/inspection-server";

export async function GET(_request: Request, { params }: { params: Promise<{ ticket: string }> }) {
  try { return Response.json(await readReferenceInspection((await params).ticket), { headers: { "Cache-Control": "private, no-store" } }); }
  catch (error) { return adsErrorResponse(error); }
}
