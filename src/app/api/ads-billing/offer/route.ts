// Post-trial offer: GET = Launch Quarter eligibility for the signed-in workspace; POST = record a shown/declined step.
import { recordPackView } from "@/lib/ops/self/pack-outcomes-server";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { trackAdsEvent } from "@/lib/ads/events";
import { getAutopilotLaunchState } from "@/lib/ads/autopilot-launch";
import { getLaunchOfferState } from "@/lib/ads/launch-offer";
import { AUTOPILOT_LAUNCH, AUTOPILOT_ON_SALE, getPlan, LAUNCH_QUARTER, offerCouponId, priceIdFor, UNLOCK_PACK } from "@/lib/ads/billing-config";
import { getBfcmState } from "@/lib/ads/bfcm-server";
import { AUTOPILOT_PLAN_KEY, autopilotForSale, usesAutopilotOffer } from "@/lib/ads/roofer-offer";
import { workspaceTrade } from "@/lib/ads/trade-server";
import { foundingSpotsLeft } from "@/lib/ads/founding-spots";
import { prisma } from "@/lib/prisma";
import { adsErrorResponse, getHomeWorkspace, isPaidWorkspace, requireUser } from "@/lib/ads/workspace";
import { getWeekTrialState } from "@/lib/ads/week-trial-server";
import { shopifyBillingFor } from "@/lib/shopify/billing-mode";

export async function GET() {
  try {
    const user = await requireUser();
    const ws = await getHomeWorkspace(user);
    // A Shopify-billed store is sold nothing here: every offer is closed (its plans live in the Shopify admin).
    if (await shopifyBillingFor({ userId: user.id, workspaceId: ws.id })) {
      return NextResponse.json({ open: false, expiresAt: null, serverNow: new Date().toISOString(), unlockPack: false, trade: null, autopilot: false, spotsLeft: null, autopilotLaunch: false, autopilotLaunchExpiresAt: null, autopilotLaunchSpotsLeft: null, bfcm: null, weekTrial: null }, { headers: { "Cache-Control": "no-store" } });
    }
    const eligible = !isPaidWorkspace(ws) && !ws.suspendedAt;
    const offerPromise = getLaunchOfferState(ws.id);
    const [state, trade, launchState, bfcm, weekTrial] = await Promise.all([
      offerPromise,
      workspaceTrade(ws.id),
      AUTOPILOT_ON_SALE && eligible ? getAutopilotLaunchState(ws.id) : Promise.resolve(null),
      getBfcmState(ws),
      eligible && offerCouponId(LAUNCH_QUARTER)
        ? offerPromise.then((s) => (s.open ? getWeekTrialState(ws, undefined, { offerOpen: true }) : { open: false, declined: false })).catch(() => null)
        : Promise.resolve(null),
    ]);
    // Trade workspaces (roofers) lead with Growth Autopilot when it can be bought (src/lib/ads/roofer-offer.ts).
    // Paused (AUTOPILOT_ON_SALE false): both Autopilot flags stay false, so every trade gets the Ad Department offer.
    const autopilotPlan = getPlan(AUTOPILOT_PLAN_KEY);
    const sellable = AUTOPILOT_ON_SALE && eligible && usesAutopilotOffer(trade) && autopilotForSale() && Boolean(autopilotPlan && priceIdFor(autopilotPlan));
    // Growth Autopilot first month ($97): finished free pack, 7 days, once, founding spot free, price + coupon configured.
    const launchConfigured = Boolean(priceIdFor(AUTOPILOT_LAUNCH) && offerCouponId(AUTOPILOT_LAUNCH));
    const needSpots = sellable || Boolean(launchState?.open && launchConfigured);
    const spots = needSpots ? await foundingSpotsLeft(prisma).catch(() => null) : null;
    const spotsLeft = sellable ? spots : null;
    const autopilot = sellable && spotsLeft !== 0;
    const launchSpots = launchState?.open && launchConfigured ? spots : null;
    const autopilotLaunch = Boolean(launchState?.open && launchConfigured && launchSpots !== 0);
    // Black Friday to Cyber Monday (server clock, real deadline): $9 unlock + bonus until bought, then the annual prepay plans.
    // serverNow lets the client run a real countdown against server time (expiresAt = 3rd ready trial ad + 72h).
    // unlockPack = the $9 downsell can be bought (the run screen shows it only after the Launch Quarter).
    return NextResponse.json(
      { open: eligible && state.open, expiresAt: state.expiresAt?.toISOString() ?? null, serverNow: new Date().toISOString(), unlockPack: eligible && Boolean(priceIdFor(UNLOCK_PACK)), trade, autopilot, spotsLeft, autopilotLaunch, autopilotLaunchExpiresAt: autopilotLaunch ? launchState?.expiresAt?.toISOString() ?? null : null, autopilotLaunchSpotsLeft: launchSpots, bfcm, weekTrial: weekTrial?.open ? weekTrial : null },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return adsErrorResponse(error);
  }
}

const Body = z.object({
  name: z.enum(["pack_guide_seen", "upsell_shown", "upsell_declined", "downsell_shown", "offer_nudge_shown", "offer_modal_shown", "offer_dismissed", "offer_clicked", "locked_bonus_shown"]),
  props: z.record(z.string(), z.union([z.string().max(80), z.number(), z.boolean()])).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const user = await requireUser();
    const parsed = Body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: "Invalid request", code: "invalid" }, { status: 400 });
    const ws = await getHomeWorkspace(user);
    if (parsed.data.name === "pack_guide_seen") {
      const id=parsed.data.props?.runId;
      if (typeof id === "string" && ws.ownerId===user.id) await recordPackView(prisma,ws.id,user.id,id);
      return NextResponse.json({ok:true});
    }
    const trade = await workspaceTrade(ws.id);
    const props: Record<string, string | number | boolean> = { ...(parsed.data.props ?? {}), ...(trade ? { trade } : {}) };
    const runId = typeof props.runId === "string" ? props.runId : undefined;
    await trackAdsEvent(parsed.data.name, { workspaceId: ws.id, userId: user.id, ...(runId ? { runId } : {}), props });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
