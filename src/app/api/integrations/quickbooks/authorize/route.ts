import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { qboAuthorizeUrl, qboEnv, signQboState } from "@/lib/owner-growth/providers/quickbooks";

export const dynamic = "force-dynamic";
const QBO_NONCE_COOKIE = "kmd_qbo_nonce";

/**
 * "Connect QuickBooks" on /ads/growth: signed state (workspace + user + browser nonce cookie), then Intuit's consent screen
 * (scope com.intuit.quickbooks.accounting; we only read). INTUIT_CLIENT_ID/SECRET unset = not available yet (no crash).
 */
export async function GET(request: NextRequest) {
  const back = (q: string) => NextResponse.redirect(new URL(`/ads/growth?quickbooks=${q}`, request.url));
  const env = qboEnv();
  if (!env) return back("unavailable");
  let access;
  try {
    access = await requireTeamAccess({ human: true });
  } catch {
    return NextResponse.redirect(new URL("/ads/login?next=/ads/growth", request.url));
  }
  if (access.role !== "owner" && access.role !== "admin") return back("owner_only");
  const nonce = randomBytes(16).toString("base64url");
  const res = NextResponse.redirect(qboAuthorizeUrl(env, signQboState({ workspaceId: access.workspace.id, userId: access.user.id, nonce }, env.clientSecret)));
  res.cookies.set(QBO_NONCE_COOKIE, nonce, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/integrations/quickbooks", maxAge: 600 });
  return res;
}
