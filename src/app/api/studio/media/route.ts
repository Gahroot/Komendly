import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { presignGet } from "@/lib/ads/storage";
import { AdsHttpError, adsErrorResponse, requireUser } from "@/lib/ads/workspace";
import { workspaceOwnsKey } from "@/lib/studio/server";
import { renderAttachments } from "@/lib/studio/contracts";

/**
 * Signed playback: 302 to a short-lived S3 URL. Either ?key=studio/<workspaceId>/... (must be one of the caller's
 * workspaces) or ?render=<id>&kind=video|poster. &download=1 forces a file download.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await requireUser();
    const sp = request.nextUrl.searchParams;
    let key = sp.get("key");
    let downloadName: string | undefined;
    const renderId = sp.get("render");
    const wantDownload = sp.get("download") === "1";
    const render = renderId
      ? await prisma.studioRender.findUnique({ where: { id: renderId }, select: { key: true, posterKey: true, version: true, ratio: true, messageId: true } })
      : null;
    if (renderId) {
      if (!render) throw new AdsHttpError(404, "not_found", "Not found.");
      key = sp.get("kind") === "poster" ? render.posterKey : render.key;
    }
    if (!key || key.length > 512 || !(await workspaceOwnsKey(user.id, key))) throw new AdsHttpError(404, "not_found", "Not found.");
    if (render && wantDownload) {
      // A labelled video of a set ("A - 9:16") downloads under its label.
      const msg = render.messageId ? await prisma.studioMessage.findUnique({ where: { id: render.messageId }, select: { attachments: true } }) : null;
      const label = renderAttachments(msg?.attachments).find((a) => a.renderId === renderId)?.label;
      const slug = label ? label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) : "";
      downloadName = slug ? `ozzy-v${render.version}-${slug}.mp4` : `ozzy-v${render.version}-${render.ratio.replace(":", "x")}.mp4`;
    } else if (wantDownload) {
      downloadName = key.split("/").pop();
    }
    const url = await presignGet(key, { seconds: 600, downloadName });
    return NextResponse.redirect(url, { status: 302, headers: { "Cache-Control": "private, max-age=300" } });
  } catch (error) {
    return adsErrorResponse(error);
  }
}
