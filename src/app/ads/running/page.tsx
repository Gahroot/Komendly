import type { Metadata } from "next";
import { AdsNav } from "@/components/ads/ads-nav";
import { RunningApp } from "@/components/ads/running/running-app";
import { RunningShell } from "@/components/ads/running/running-shell";
import { RUNNING_PATH } from "@/lib/ads/running/contracts";
import { loadRunningView } from "@/lib/ads/running/server";
import { loadRunningPage } from "@/lib/ads/running/shell-server";
import { AdsHttpError } from "@/lib/ads/workspace";
import { notFound } from "next/navigation";

export const metadata: Metadata = { title: { absolute: "Running ads" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** The owner's published ads: what is running, this month's numbers, a monthly limit and a pause button. Membership and plan are checked in the DB. */
export default async function RunningAdsPage() {
  const ctx = await loadRunningPage(RUNNING_PATH);
  const view = await loadRunningView(ctx.workspace).catch((e) => { if (e instanceof AdsHttpError && e.status === 404) notFound(); throw e; });
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <main>
        <RunningShell active="running" counts={ctx.counts} reconnect={view.access === "ok" ? view.reconnect : false} tabs={view.access === "ok"}>
          <RunningApp initial={view} />
        </RunningShell>
      </main>
    </div>
  );
}
