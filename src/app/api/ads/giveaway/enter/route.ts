// Giveaway entry for a signed-in person (signed-out entrants enter through sign-up: the /giveaway form's kmd_gw cookie
// is read by /api/ads/auth/signup and /login). One entry per person (idempotent). People only: API keys are refused,
// because automated entries are void under the Official Rules.
import { NextRequest, NextResponse } from "next/server";
import { parseBearer } from "@/lib/agent-keys/policy";
import { rateLimit } from "@/lib/ads/abuse";
import { enterGiveaway, firstTouchFrom } from "@/lib/ads/giveaway-server";
import { adsErrorResponse, AdsHttpError, getOrCreateWorkspace, requireUser } from "@/lib/ads/workspace";

export async function POST(request: NextRequest) {
  try {
    if (parseBearer(request.headers.get("authorization"))) throw new AdsHttpError(403, "people_only", "Enter the giveaway yourself on komendly.com/giveaway.");
    const user = await requireUser();
    if (!(await rateLimit(`giveaway-enter:${user.id}`, 10, 3600))) throw new AdsHttpError(429, "rate_limited", "Too many tries. Try again later.");
    const ws = await getOrCreateWorkspace(user);
    if (ws.suspendedAt) throw new AdsHttpError(403, "suspended", "This account can't enter the giveaway.");
    const result = await enterGiveaway({ user, workspace: ws, entry: await request.json().catch(() => null), firstTouch: firstTouchFrom((n) => request.cookies.get(n)?.value), via: "signed_in" });
    switch (result.status) {
      case "created": return NextResponse.json({ ok: true, status: "entered" }, { status: 201 });
      case "already": return NextResponse.json({ ok: true, status: "already_entered" });
      case "closed": throw new AdsHttpError(410, "closed", "Entries are closed.");
      case "invalid": throw new AdsHttpError(400, "invalid_input", result.error);
    }
  } catch (error) {
    return adsErrorResponse(error);
  }
}
