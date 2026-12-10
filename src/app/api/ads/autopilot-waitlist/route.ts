// Growth Autopilot waitlist (it is built but paused for sale: AUTOPILOT_ON_SALE false). Signed-in only (the middleware
// 401s a request with no session cookie). One AdsEvent row `autopilot_waitlist` per user; the atomic rateLimit claim is the
// replay guard, so a double click or a retry never writes a second row. Sends nothing: when the plan opens, the
// waitlist is every user with this event (docs/product/offer-hormozi-2026-12.md).
import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/ads/abuse";
import { AUTOPILOT_REGULAR_PRICE_CENTS } from "@/lib/ads/billing-config";
import { prisma } from "@/lib/prisma";
import { adsErrorResponse, requireUser } from "@/lib/ads/workspace";

export const AUTOPILOT_WAITLIST_EVENT = "autopilot_waitlist";
const ONE_YEAR_SECONDS = 365 * 86_400;

export async function POST() {
  try {
    const user = await requireUser();
    const first = await rateLimit(`${AUTOPILOT_WAITLIST_EVENT}:${user.id}`, 1, ONE_YEAR_SECONDS);
    if (first) {
      const already = await prisma.adsEvent.findFirst({ where: { name: AUTOPILOT_WAITLIST_EVENT, userId: user.id }, select: { id: true } });
      if (!already) await prisma.adsEvent.create({ data: { name: AUTOPILOT_WAITLIST_EVENT, userId: user.id, props: { system: "pricing", referencePriceCents: AUTOPILOT_REGULAR_PRICE_CENTS } } });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
