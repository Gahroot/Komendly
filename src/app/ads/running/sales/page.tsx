import type { Metadata } from "next";
import { Megaphone } from "lucide-react";
import { AdsNav } from "@/components/ads/ads-nav";
import { RunningShell } from "@/components/ads/running/running-shell";
import { SalesApp } from "@/components/ads/running/sales-app";
import { EmptyState } from "@/components/ui/empty-state";
import { loadSales } from "@/lib/ads/running/sales-server";
import { loadRunningPage } from "@/lib/ads/running/shell-server";

export const metadata: Metadata = { title: { absolute: "Sales" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** What Facebook counted for the owner's ads: four numbers, a date pill row, and an honest "Not connected" for the store's own orders. */
export default async function SalesPage() {
  const ctx = await loadRunningPage("/ads/running/sales");
  const view = ctx.plan === "ok" ? await loadSales(ctx.workspace, "7d") : null;
  const ok = view && view.access === "ok" ? view : null;
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <main>
        <RunningShell active="sales" counts={ctx.counts} reconnect={ok ? ok.reconnect : ctx.reconnect} tabs={!!ok}>
          {ok ? <SalesApp initial={ok} />
            : <EmptyState icon={Megaphone} title="Running ads is part of the paid plan." description="Pick your ads, publish them, and Ozzy keeps them running within your monthly limit." action={{ label: "See plans", href: "/ads/billing" }} />}
        </RunningShell>
      </main>
    </div>
  );
}
