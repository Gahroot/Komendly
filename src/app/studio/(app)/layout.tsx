import { redirect } from "next/navigation";
import { WorkspaceProvider } from "@/components/workspaces/workspace-context";
import { workspaceView } from "@/lib/ads/client-workspaces-server";
import { getCurrentUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** Signed-in only: /studio and /studio/<id>. (The invite landing sits outside this group and stays public.) */
export default async function StudioAppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/ads/login?next=/studio");
  return <WorkspaceProvider view={await workspaceView(user)}>{children}</WorkspaceProvider>;
}
