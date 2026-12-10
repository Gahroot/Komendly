import { NextResponse } from "next/server";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { AdsHttpError } from "@/lib/ads/workspace";
import { finishOrganicConnect } from "@/lib/growth/organic/customer-server";

export const dynamic = "force-dynamic";

/** Meta redirects here (this exact URL, or META_ORGANIC_REDIRECT_URI, must be a Valid OAuth Redirect URI of the Meta app). */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const back = (q: string) => NextResponse.redirect(new URL(`/ads/growth?organic=${q}`, url.origin));
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state) return back("cancelled");
  try {
    const a = await requireTeamAccess({ human: true });
    const r = await finishOrganicConnect({ state, code, userId: a.user.id });
    return back(r.status);
  } catch (e) {
    if (!(e instanceof AdsHttpError)) console.error("[organic] callback failed", e);
    return back(e instanceof AdsHttpError ? encodeURIComponent(e.code ?? "error") : "error");
  }
}
