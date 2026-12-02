// What the public (CDN-cached) /pricing page may tell THIS signed-in viewer about the $97 first month. The page itself
// is the same for everyone, so it asks here once the visitor is known to be signed in. Read-only (never creates a
// workspace); same rule as the signed-in pricing page (pricingViewer). Never cached. Any failure = "say nothing about $97".
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { pricingViewer } from "@/lib/ads/first-month-viewer";

export async function GET() {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401, headers });
    const v = await pricingViewer(user);
    return NextResponse.json({ signedIn: true, onPlan: v.onPlan, firstMonth: v.firstMonth.state === "open" ? { state: "open", expiresAt: v.firstMonth.expiresAt?.toISOString() ?? null } : { state: v.firstMonth.state } }, { headers });
  } catch {
    return NextResponse.json({ signedIn: true, onPlan: false, firstMonth: { state: "none" } }, { headers });
  }
}
