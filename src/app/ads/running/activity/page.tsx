import type { Metadata } from "next";
import { Megaphone } from "lucide-react";
import { AdsNav } from "@/components/ads/ads-nav";
import { ActivityApp } from "@/components/ads/running/activity-app";
import { RunningShell } from "@/components/ads/running/running-shell";
import { EmptyState } from "@/components/ui/empty-state";
import { loadFeed } from "@/lib/ads/running/feed-server";
import { loadRunningPage } from "@/lib/ads/running/shell-server";

export const metadata: Metadata = { title: { absolute: "Activity" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** What you and Ozzy did with your ads, one sentence a row, plus the choice to get an email when Ozzy needs you. */
export default async function ActivityPage() {
  const ctx = await loadRunningPage("/ads/running/activity");
  const view = ctx.plan === "ok" ? await loadFeed(ctx.access) : null;
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <main>
        <RunningShell active="activity" counts={ctx.counts} reconnect={ctx.reconnect} tabs={!!view}>
          {view ? <ActivityApp initial={view} nowIso={new Date().toISOString()} />
            : <EmptyState icon={Megaphone} title="Running ads is part of the paid plan." description="Pick your ads, publish them, and Ozzy keeps them running within your monthly limit." action={{ label: "See plans", href: "/ads/billing" }} />}
        </RunningShell>
      </main>
    </div>
  );
}
