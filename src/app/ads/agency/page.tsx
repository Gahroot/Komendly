import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AdsNav } from "@/components/ads/ads-nav";
import { AgencyBoard } from "@/components/ads/agency/agency-board";
import { AgencyHeader, AgencyLocked, agencyFaq } from "@/components/ads/agency/agency-info";
import { PageFaq } from "@/components/ads/page-faq";
import { Card, CardContent } from "@/components/ui/card";
import { getCurrentUser } from "@/lib/auth";
import { getOrCreateWorkspace } from "@/lib/ads/workspace";
import { agencyEnabled, isAgencyWorkspace, loadAgencyView } from "@/lib/customer-intel/agency-server";

export const metadata: Metadata = { title: { absolute: "Your clients" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function AgencyPage() {
  const user = await getCurrentUser();
  if (!user) redirect(`/ads/login?next=${encodeURIComponent("/ads/agency")}`);
  const ws = await getOrCreateWorkspace(user);
  // The client board is a switched feature (sys_agency_ops): off for everyone = no such page. On: Agency customers get the
  // board; everyone else gets one plain page that says what it is and where the plan is (not a 404).
  if (!(await agencyEnabled())) notFound();
  if (!isAgencyWorkspace(ws)) {
    return (
      <div className="min-h-screen bg-background text-foreground">
        <AdsNav signedIn />
        <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6"><AgencyLocked /></main>
      </div>
    );
  }
  const view = await loadAgencyView(ws);
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn extraLinks={[{ href: "/ads/agency", label: "Your clients" }]} />
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        <AgencyHeader />
        {view.rows.length === 0 ? (
          <Card><CardContent className="py-8 text-sm text-muted-foreground">No clients yet. Make a pack for a client&apos;s website to add them here.</CardContent></Card>
        ) : (
          <AgencyBoard rows={view.rows} due={view.due} credits={view.credits} dropCost={view.dropCost} unlimited={view.unlimited} pooled30d={view.pooled30d} />
        )}
        <PageFaq items={agencyFaq()} />
      </main>
    </div>
  );
}
