import { NextResponse, type NextRequest } from "next/server";
import { approveAnswer } from "@/lib/owner-growth/pilot-history-server";
import { requireDeskAccess } from "@/lib/owner-growth/desk-access";
import { adsErrorResponse, AdsHttpError } from "@/lib/ads/workspace";
import { connectStripe, disconnectStripe, setDigest } from "@/lib/owner-growth/results-server";
import { connectCalcom, disconnectCalcom, disconnectQuickBooks } from "@/lib/owner-growth/providers-server";
import { loadGrowthView, rereadSite, saveBrief, sendTestInquiry, setPaused, setStandingPolicy, startBriefFromUrl } from "@/lib/owner-growth/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Owner view: onboarding, needs approval, handled, business results, pause state, policy, inbound URL. Membership checked in the DB. */
export async function GET(req: NextRequest) {
  try {
    return NextResponse.json(await loadGrowthView(await requireDeskAccess(req), req.nextUrl.origin), { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    return adsErrorResponse(e);
  }
}

/**
 * { action: "pause" | "resume" } | { action: "site", url } | { action: "reread" } | { action: "brief", brief, notifyEmail, confirm? }
 * | { action: "policy", autoSend, ..., agreed } | { action: "test_inquiry" }
 * | { action: "stripe_connect", key } (restricted read-only key) | { action: "stripe_disconnect" } | { action: "digest", on }
 * | { action: "calcom_connect", key? } (API key, or none = webhook + generated secret) | { action: "calcom_disconnect" }
 * | { action: "quickbooks_disconnect" } (QuickBooks connects through /api/integrations/quickbooks/authorize)
 */
export async function PATCH(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as { action?: unknown; url?: unknown; key?: unknown; on?: unknown } | null;
    const action = body?.action;
    // Pausing is safe from anywhere (incl. agents); granting send authority is for a signed-in human.
    const access = await requireDeskAccess(req, { human: action === "approve_fact" || action === "policy" || action === "resume" || action === "stripe_connect" || action === "stripe_disconnect" || action === "digest" || action === "calcom_connect" || action === "calcom_disconnect" || action === "quickbooks_disconnect" });
    const origin = req.nextUrl.origin;
    if (action === "pause" || action === "resume") await setPaused(access, action === "pause", origin);
    else if (action === "approve_fact") await approveAnswer(access, (body as {fact?:unknown}).fact);
    else if (action === "site") await startBriefFromUrl(access, body?.url);
    else if (action === "reread") await rereadSite(access);
    else if (action === "brief") await saveBrief(access, body);
    else if (action === "policy") await setStandingPolicy(access, body);
    else if (action === "test_inquiry") await sendTestInquiry(access, origin);
    else if (action === "stripe_connect") await connectStripe(access, body?.key);
    else if (action === "stripe_disconnect") await disconnectStripe(access);
    else if (action === "digest") await setDigest(access, body?.on);
    else if (action === "calcom_connect") await connectCalcom(access, { key: body?.key }, origin);
    else if (action === "calcom_disconnect") await disconnectCalcom(access);
    else if (action === "quickbooks_disconnect") await disconnectQuickBooks(access);
    else throw new AdsHttpError(400, "invalid", "Unknown action.");
    return NextResponse.json(await loadGrowthView(access, origin), { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    return adsErrorResponse(e);
  }
}
