import { NextResponse } from "next/server";
import { adsErrorResponse } from "@/lib/ads/workspace";
import { forgetMemory, requireCaptainOwner } from "@/lib/captain/server";

/** { forget: key }: the owner removes something Ozzy remembers. Owner cookie only (Bearer refused). */
export async function POST(request: Request) {
  try {
    const access = await requireCaptainOwner();
    return NextResponse.json(await forgetMemory(access, await request.json().catch(() => null)));
  } catch (error) {
    return adsErrorResponse(error);
  }
}
