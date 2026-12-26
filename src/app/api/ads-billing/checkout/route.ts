import type { NextRequest } from "next/server";
import { adsCheckout } from "@/lib/ads/ads-checkout";
import { adsErrorResponse, requireUser } from "@/lib/ads/workspace";

export async function POST(request: NextRequest) {
  try {
    const user = await requireUser();
    return await adsCheckout(request, user, await request.json().catch(() => null));
  } catch (error) {
    return adsErrorResponse(error);
  }
}
