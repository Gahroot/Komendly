import type { Metadata } from "next";
import { Megaphone } from "lucide-react";
import { AdsNav } from "@/components/ads/ads-nav";
import { ApprovalsApp } from "@/components/ads/running/approvals-app";
import { RunningShell } from "@/components/ads/running/running-shell";
import { EmptyState } from "@/components/ui/empty-state";
import { loadApprovals } from "@/lib/ads/running/approvals-server";
import { loadRunningPage } from "@/lib/ads/running/shell-server";

export const metadata: Metadata = { title: { absolute: "Needs your OK" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** What Ozzy wants to change and hasn't: the owner taps OK or Not now. Ask-first: ignoring an ask changes nothing. */
export default async function ApprovalsPage() {
  const ctx = await loadRunningPage("/ads/running/approvals");
  const view = ctx.plan === "ok" ? await loadApprovals(ctx.workspace, ctx.access.role) : null;
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <main>
        <RunningShell active="approvals" counts={ctx.counts} reconnect={ctx.reconnect} tabs={!!view}>
          {view ? <ApprovalsApp initial={view} nowIso={new Date().toISOString()} />
            : <EmptyState icon={Megaphone} title="Running ads is part of the paid plan." description="Pick your ads, publish them, and Ozzy keeps them running within your monthly limit." action={{ label: "See plans", href: "/ads/billing" }} />}
        </RunningShell>
      </main>
    </div>
  );
}
