import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { adsCheckout } from "@/lib/ads/ads-checkout";
import { LAUNCH_QUARTER } from "@/lib/ads/billing-config";
import { saveLinkAccess, saveLinkMayPay } from "@/lib/ads/save-link-server";
import { adsErrorResponse } from "@/lib/ads/workspace";

const Body = z.object({ token: z.string().min(1).max(2000), weekTrial: z.boolean().optional() });

/** Pay from the save page without signing in: only the first-month offer (or its free week), only for a first-time buyer. */
export async function POST(request: NextRequest) {
  try {
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid request", code: "invalid" }, { status: 400 });
    const { token, weekTrial } = parsed.data;
    const { user, workspace } = await saveLinkAccess(token);
    if (!(await saveLinkMayPay(user, workspace))) return NextResponse.json({ error: "Please sign in to Komendly to do this.", code: "sign_in" }, { status: 409 });
    return await adsCheckout(
      request,
      user,
      { kind: "offer", key: LAUNCH_QUARTER.key, placement: "save_page", ...(weekTrial ? { weekTrial: true } : {}) },
      token,
      { shopifyChecked: true, homeWorkspace: workspace },
    );
  } catch (error) {
    return adsErrorResponse(error);
  }
}
