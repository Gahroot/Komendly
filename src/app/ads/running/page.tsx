import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AdsNav } from "@/components/ads/ads-nav";
import { RunningApp } from "@/components/ads/running/running-app";
import { getCurrentUser } from "@/lib/auth";
import { RUNNING_PATH } from "@/lib/ads/running/contracts";
import { loadRunningView } from "@/lib/ads/running/server";
import { shopifyBillingFor } from "@/lib/shopify/billing-mode";
import { AdsHttpError, getOrCreateWorkspace } from "@/lib/ads/workspace";

export const metadata: Metadata = { title: { absolute: "Running ads" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** The owner's published ads: what is running, this month's numbers, a monthly limit and a pause button. Membership and plan are checked in the DB. */
export default async function RunningAdsPage() {
  const user = await getCurrentUser();
  if (!user) redirect(`/ads/login?next=${encodeURIComponent(RUNNING_PATH)}`);
  if (await shopifyBillingFor({ userId: user.id })) redirect("/ads/billing");
  const ws = await getOrCreateWorkspace(user);
  const view = await loadRunningView(ws).catch((e) => { if (e instanceof AdsHttpError && e.status === 404) notFound(); throw e; });
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <main><RunningApp initial={view} /></main>
    </div>
  );
}
