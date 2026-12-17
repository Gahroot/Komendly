import { requireSetupOwner } from "@/lib/ads/meta/setup-server";
import { NextResponse } from "next/server";
import { requireMetaAccess } from "@/lib/ads/meta/access";
import { metaAppConfig, metaPublishMode } from "@/lib/ads/meta/config";
import { metaConnectErrorHtml, resolveMetaConnectTarget, setMetaConnectCookie } from "@/lib/ads/meta/connect-return";
import { partnerConnectTarget, startMetaConnect } from "@/lib/ads/meta/oauth-flow";
import { AdsHttpError, adsErrorResponse, getOrCreateWorkspace, requireUser } from "@/lib/ads/workspace";

/** `?forWorkspace=<id>` (admins only): connect Komendly's own Meta login to a customer workspace via partner access. */
export async function GET(request: Request) {
  const target = resolveMetaConnectTarget(request);
  try {
    const user = await requireUser();
    const forWorkspace = new URL(request.url).searchParams.get("forWorkspace");
    const authorizeUrl = forWorkspace
      ? await startMetaConnect({ config: metaAppConfig(), mode: "graph", workspaceId: await partnerConnectTarget(user, forWorkspace), userId: user.id, viaPartner: true })
      : await (async () => {
          const workspace = await getOrCreateWorkspace(user);
          requireSetupOwner(workspace,user.id);
          await requireMetaAccess(workspace);
          return startMetaConnect({ config: metaAppConfig(), mode: metaPublishMode(), workspaceId: workspace.id, userId: user.id });
        })();
    const res = NextResponse.redirect(authorizeUrl);
    setMetaConnectCookie(res, target, request);
    return res;
  } catch (error) {
    if ((request.headers.get("accept") ?? "").includes("text/html")) {
      const status = error instanceof AdsHttpError ? error.status : 500;
      const message = error instanceof AdsHttpError ? error.message : "Couldn't start Meta connection. Please try again.";
      if (!(error instanceof AdsHttpError)) console.error("[ads/meta] connect failed", error);
      return new NextResponse(metaConnectErrorHtml({ status, message, returnTo: target.next }), {
        status,
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
      });
    }
    return adsErrorResponse(error);
  }
}
