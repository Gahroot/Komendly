import { packDownload } from "@/lib/ads/pack-download-server";
import { saveLinkAccess, saveLinkRunId } from "@/lib/ads/save-link-server";

/** "Download all" from a save link (no sign-in; the signed token is the permission). */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return packDownload(request, saveLinkRunId(token) ?? "", () => saveLinkAccess(token), "save_link");
}
