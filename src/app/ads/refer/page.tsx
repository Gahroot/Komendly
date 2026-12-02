import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdsNav } from "@/components/ads/ads-nav";
import { ReferView } from "@/components/growth/refer-view";
import { getCurrentUser } from "@/lib/auth";
import { getPlan } from "@/lib/ads/billing-config";
import { referralSummary } from "@/lib/ads/referrals";
import { getOrCreateWorkspace } from "@/lib/ads/workspace";

export const metadata: Metadata = { title: { absolute: "Give 10, get 10" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function ReferPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/ads/login?next=/ads/refer");
  const ws = await getOrCreateWorkspace(user);
  const s = await referralSummary(user, ws);
  const starter = getPlan("starter");
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <ReferView link={s.shareUrl} friends={s.friends} credits={s.credits} rewardedCount={s.rewardedCount} freeMonth={s.freeMonth} starterPrice={starter ? `$${starter.priceCents / 100}` : "$49"} />
    </div>
  );
}
