import { NextResponse } from "next/server";
import { adsErrorResponse } from "@/lib/ads/workspace";
import { decideProposal, requireCaptainOwner } from "@/lib/captain/server";

type Ctx = { params: Promise<{ id: string }> };

/**
 * { decision: "approve" | "decline", consentText }: the owner's click on Captain's exact consent text. Spending changes happen
 * only here, signed in on komendly.com (Bearer / MCP refused), decided once, re-validated and run through existing machinery.
 */
export async function POST(request: Request, { params }: Ctx) {
  try {
    const access = await requireCaptainOwner();
    const body: unknown = await request.json().catch(() => null);
    return NextResponse.json(await decideProposal(access, (await params).id, body));
  } catch (error) {
    return adsErrorResponse(error);
  }
}
