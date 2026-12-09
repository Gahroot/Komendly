import { NextRequest, NextResponse } from "next/server";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { connectQuickBooks } from "@/lib/owner-growth/providers-server";
import { qboEnv, verifyQboState } from "@/lib/owner-growth/providers/quickbooks";

export const dynamic = "force-dynamic";
const NONCE_COOKIE = "kmd_qbo_nonce";

/**
 * OAuth redirect URI. Register exactly https://www.komendly.com/api/integrations/quickbooks/callback (or INTUIT_REDIRECT_URI)
 * in the Intuit app (Production and Development keys). Intuit sends ?code&state&realmId. The state must match the signed-in
 * user, their workspace and the nonce cookie set by /authorize.
 */
export async function GET(request: NextRequest) {
  const back = (q: string) => NextResponse.redirect(new URL(`/ads/growth?quickbooks=${q}`, request.url));
  const sp = request.nextUrl.searchParams;
  if (sp.get("error")) return back("denied");
  const env = qboEnv();
  if (!env) return back("unavailable");
  const st = verifyQboState(sp.get("state"), env.clientSecret);
  const code = sp.get("code");
  const realmId = sp.get("realmId");
  if (!st || st.nonce !== request.cookies.get(NONCE_COOKIE)?.value) return back("expired");
  if (!code || !realmId) return back("error");
  try {
    const access = await requireTeamAccess({ human: true });
    if (access.workspace.id !== st.workspaceId || access.user.id !== st.userId) return back("expired");
    await connectQuickBooks(access, { code, realmId });
  } catch (e) {
    console.error("[quickbooks] callback failed", e instanceof Error ? e.message : e);
    return back("error");
  }
  const res = back("connected");
  res.cookies.delete({ name: NONCE_COOKIE, path: "/api/integrations/quickbooks" });
  return res;
}
