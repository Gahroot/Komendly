import type { Metadata } from "next";
import { Megaphone } from "lucide-react";
import { AdsNav } from "@/components/ads/ads-nav";
import { LeadsApp } from "@/components/ads/running/leads-app";
import { RunningShell } from "@/components/ads/running/running-shell";
import { EmptyState } from "@/components/ui/empty-state";
import { loadLeads } from "@/lib/ads/running/leads-server";
import { loadRunningPage } from "@/lib/ads/running/shell-server";

export const metadata: Metadata = { title: { absolute: "Leads" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** People who filled in the form on the owner's ad: Call, Text, and one of four statuses. */
export default async function LeadsPage() {
  const ctx = await loadRunningPage("/ads/running/leads");
  const view = ctx.plan === "ok" ? await loadLeads(ctx.workspace.id) : null;
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <main>
        <RunningShell active="leads" counts={ctx.counts} reconnect={ctx.reconnect} tabs={!!view}>
          {view ? <LeadsApp initial={view} nowIso={new Date().toISOString()} />
            : <EmptyState icon={Megaphone} title="Running ads is part of the paid plan." description="Pick your ads, publish them, and Ozzy keeps them running within your monthly limit." action={{ label: "See plans", href: "/ads/billing" }} />}
        </RunningShell>
      </main>
    </div>
  );
}
