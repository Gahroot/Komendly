import { assetDownload } from "@/lib/ads/asset-download-server";
import { requireWorkspaceMember } from "@/lib/ads/workspace";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return assetDownload(request, id, () => requireWorkspaceMember({ assetId: id }));
}
