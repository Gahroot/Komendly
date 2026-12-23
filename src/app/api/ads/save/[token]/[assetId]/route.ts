import { assetDownload } from "@/lib/ads/asset-download-server";
import { saveLinkAccess } from "@/lib/ads/save-link-server";

/** One ad from a save link (no sign-in; the signed token is the permission, for this pack's files only). */
export async function GET(request: Request, { params }: { params: Promise<{ token: string; assetId: string }> }) {
  const { token, assetId } = await params;
  return assetDownload(request, assetId, () => saveLinkAccess(token, assetId), "save_link");
}
