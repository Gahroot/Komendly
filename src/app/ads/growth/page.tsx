import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { AdsNav } from "@/components/ads/ads-nav";
import { GrowthApp } from "@/components/ads/growth/growth-app";
import { AdsHttpError } from "@/lib/ads/workspace";
import { getCurrentUser } from "@/lib/auth";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { loadGrowthView } from "@/lib/owner-growth/server";

export const metadata: Metadata = { title: { absolute: "Ozzy's desk" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Owner growth service: approvals, what Ozzy handled, business results, pause. Membership + plan are checked in the DB. */
export default async function GrowthPage({ searchParams }: { searchParams: Promise<{ workspace?: string | string[] }> }) {
  const { workspace } = await searchParams;
  if (Array.isArray(workspace)) notFound();
  const next = workspace === undefined ? "/ads/growth" : `/ads/growth?workspace=${encodeURIComponent(workspace)}`;
  const user = await getCurrentUser();
  if (!user) redirect(`/ads/login?next=${encodeURIComponent(next)}`);
  const access = await requireTeamAccess({ deskWorkspace: workspace }).catch(error => {
    if (error instanceof AdsHttpError && error.status === 403) notFound();
    throw error;
  });
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host") ?? "www.komendly.com"}`;
  const view = await loadGrowthView(access, origin);
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <main>
        <GrowthApp key={access.workspace.id} initial={view} start={view.websitePilot ? "desk" : undefined} />
      </main>
    </div>
  );
}
