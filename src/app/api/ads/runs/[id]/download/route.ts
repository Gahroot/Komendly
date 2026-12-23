import { packDownload } from "@/lib/ads/pack-download-server";
import { requireWorkspaceMember } from "@/lib/ads/workspace";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return packDownload(request, id, () => requireWorkspaceMember({ runId: id }));
}
