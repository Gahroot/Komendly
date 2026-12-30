import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { AdsNav } from "@/components/ads/ads-nav";
import { StartRunRunner } from "@/components/ads/start-run-runner";
import { BfcmBanner } from "@/components/ads/bfcm-offer";
import { BFCM_ENDS_AT, BFCM_UNLOCK_BONUS_CREDITS, isBfcmActive } from "@/lib/ads/bfcm";
import { UNLOCK_PACK } from "@/lib/ads/billing-config";
import { signedOutStartHref } from "@/lib/ads/auth-flow";
import { syncAdsCheckout } from "@/lib/ads/billing-sync";
import { getHomeWorkspace } from "@/lib/ads/workspace";

export const metadata = { title: { absolute: "Starting your ads" }, robots: { index: false, follow: false } };

export default async function AdsStartPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const params = await searchParams;
  const user = await getCurrentUser();
  if (!user) {
    // New people arrive here from ads and shared links: sign-up first (it resumes /ads/start?url=... afterwards).
    redirect(signedOutStartHref(params));
  }
  if (params.checkout === "success" && params.session_id) {
    const ws = await getHomeWorkspace(user);
    await syncAdsCheckout(params.session_id, ws.id).catch(() => null);
  }
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      {isBfcmActive() && <div className="px-4"><BfcmBanner endsAt={BFCM_ENDS_AT.toISOString()} serverNow={new Date().toISOString()} text={`Once your free ads are ready: unlock the rest of your pack for $${UNLOCK_PACK.priceCents / 100}. You get ${UNLOCK_PACK.credits + BFCM_UNLOCK_BONUS_CREDITS} credits for new ads (normally ${UNLOCK_PACK.credits}).`} /></div>}
      <main className="flex justify-center px-4 py-16 sm:py-24">
        <Suspense>
          <StartRunRunner />
        </Suspense>
      </main>
    </div>
  );
}
