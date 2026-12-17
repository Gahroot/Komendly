import { NextResponse, type NextRequest } from "next/server";
import { currentAgent } from "@/lib/agent-keys/context";
import { requireDeskAccess } from "@/lib/owner-growth/desk-access";
import { adsErrorResponse, AdsHttpError } from "@/lib/ads/workspace";
import { chooseOrganicPage, disconnectOrganic, loadOrganicView, organicPageChoices, saveOrganicPolicy, setOrganicPaused } from "@/lib/growth/organic/customer-server";

export const dynamic = "force-dynamic";
const NO_STORE = { "cache-control": "private, no-store" };

/** Organic content view: connection + exact missing permissions, policy, calendar, measured results, what is unsupported. */
export async function GET(req: NextRequest) {
  try {
    const a = await requireDeskAccess(req);
    const view = await loadOrganicView(a, !currentAgent());
    const choices = req.nextUrl.searchParams.get("pages") === "1" ? await organicPageChoices(a) : undefined;
    return NextResponse.json({ ...view, pageChoices: choices }, { headers: NO_STORE });
  } catch (e) {
    return adsErrorResponse(e);
  }
}

/**
 * { action: "pause" } (anyone with access, incl. agents) | { action: "resume" } | { action: "policy", ...policy, agreed? } | { action: "choose_page", pageId } | { action: "disconnect" }.
 * Everything except pause is human-only (signed-in browser session): agents and API keys are refused.
 */
export async function PATCH(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    const action = body?.action;
    if (action !== "pause" && action !== "resume" && action !== "policy" && action !== "choose_page" && action !== "disconnect") throw new AdsHttpError(400, "bad_request", "Unknown action.");
    const a = await requireDeskAccess(req, { human: action !== "pause" });
    if (action === "pause" || action === "resume") await setOrganicPaused(a, action === "pause");
    else if (action === "policy") await saveOrganicPolicy(a, body);
    else if (action === "choose_page") await chooseOrganicPage(a, body?.pageId);
    else await disconnectOrganic(a);
    return NextResponse.json(await loadOrganicView(a), { headers: NO_STORE });
  } catch (e) {
    return adsErrorResponse(e);
  }
}
