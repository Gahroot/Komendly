import { NextResponse, type NextRequest } from "next/server";
import { fingerprintFrom } from "@/lib/ads/run";
import { adsErrorResponse } from "@/lib/ads/workspace";
import { decideProposal, requireCaptainOwner } from "@/lib/captain/server";

type Ctx = { params: Promise<{ id: string }> };

/**
 * { decision: "approve" | "decline", consentText }: the owner's click on Captain's exact consent text. Spending changes happen
 * only here, signed in on komendly.com (Bearer / MCP refused), decided once, re-validated and run through existing machinery.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    const access = await requireCaptainOwner();
    const body: unknown = await request.json().catch(() => null);
    // The request fingerprint keeps startRun's rate / abuse checks for a credit-paid ad pack approved here.
    return NextResponse.json(await decideProposal(access, (await params).id, body, { fp: fingerprintFrom(request) }));
  } catch (error) {
    return adsErrorResponse(error);
  }
}
