import { notFound, redirect } from "next/navigation";
import { openFirstPath } from "@/lib/ads/client-workspaces-server";
import { withQuery } from "@/lib/hub/safe-next";
import { StudioChat } from "@/components/studio-chat/studio-chat";
import { syncAdsCheckout } from "@/lib/ads/billing-sync";
import { AdsHttpError } from "@/lib/ads/workspace";
import { captainEnabled, railData } from "@/lib/studio/page-data";
import { loadStudioThread, requireStudioSession } from "@/lib/studio/server";

export default async function StudioSessionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ checkout?: string; session_id?: string }> }) {
  const { id } = await params;
  const { checkout, session_id } = await searchParams;
  const access = await requireStudioSession(id).catch((e: unknown) => {
    if (e instanceof AdsHttpError) return null;
    throw e;
  });
  if (!access) notFound();
  const first = await openFirstPath(access.user, access.workspace, withQuery(`/studio/${id}`, { checkout, session_id }));
  if (first) redirect(first);
  // Back from paying at the Studio paywall: fulfil now (idempotent with the webhook) so the new credits show before she sends again.
  if (checkout === "success") await syncAdsCheckout(session_id, access.workspace.parentWorkspaceId ?? access.workspace.id);
  const [thread, rail] = await Promise.all([loadStudioThread(access.session, access.workspace), railData(access.workspace)]);
  const captain = await captainEnabled(access.user, access.workspace, access.session.id);
  return <StudioChat captain={captain} key={id} initial={thread} sessions={rail.sessions} />;
}
