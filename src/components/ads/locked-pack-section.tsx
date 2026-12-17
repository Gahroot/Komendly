"use client";

import { Lock } from "lucide-react";
import { BillingActionButton } from "@/app/ads/billing/_components/billing-action-button";
import { FREE_TRIAL_ADS } from "@/lib/ads/bonus-access";
import { UNLOCK_PACK } from "@/lib/ads/billing-config";
import { UNLOCK_BUTTON_LABEL } from "@/lib/ads/run-labels";
import { postOfferEvent } from "@/lib/ads/offer-client";
import { firstInSession, useShownWhenVisible } from "@/lib/ads/offer-session";
import { adDepartmentOffer, liveCtaLabel, livePriceLine, unlockPackCredits } from "@/lib/ads/offer-value";
import { isBfcmActive } from "@/lib/ads/bfcm";
import { useLaunchOffer } from "@/hooks/useLaunchOffer";
import type { AdView } from "@/lib/ads/run-types";
import { trackOfferView } from "./launch-quarter-card";
import { PreviewImage } from "@/components/ads/ad-media";
import { PROOF, proofQuoteLine } from "@/lib/ads/proof";
import { useShopifyBilling } from "@/components/shopify/billing-context";

const usd = (cents: number) => `$${(cents / 100).toFixed(0)}`;

function LockedAdCard({ ad }: { ad: AdView }) {
  return (
    <figure className="space-y-2.5">
      <div className="relative aspect-[4/5] overflow-hidden rounded-2xl border bg-muted shadow-sm">
        <PreviewImage src={ad.lockedPreviewUrl} compact className="absolute inset-0 size-full" imgClassName="scale-110 object-cover blur-sm" />
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/30 p-4 text-center">
          <span className="flex size-10 items-center justify-center rounded-full border bg-background/90 shadow-sm"><Lock className="size-4" /></span>
          <span className="text-sm font-medium">Ready. Unlock to download</span>
        </div>
      </div>
      {ad.headline && <figcaption className="line-clamp-2 px-1 text-sm font-medium leading-snug text-muted-foreground">{ad.headline}</figcaption>}
    </figure>
  );
}

/**
 * Trial ads past the free pack limit: blurred, with the $9 unlock and the Ad Department offer. Renders nothing when none are locked.
 * upsellLine=false hides the Ad Department line (roofer workspaces while Growth Autopilot is the offer on screen).
 */
export function LockedPackSection({ runId, ads, unlockAvailable, freeAds, upsellLine = true }: { runId: string; ads: AdView[]; unlockAvailable: boolean; freeAds?: number | null; upsellLine?: boolean }) {
  const ready = ads.filter((a) => a.status === "ready");
  const n = ready.length;
  const shownRef = useShownWhenVisible<HTMLElement>(n > 0, () => {
    if (!firstInSession(`locked_pack_shown:${runId}`)) return;
    trackOfferView("unlock_pack");
    postOfferEvent("locked_bonus_shown", { placement: "locked_pack", runId, locked: n, unlockPack: unlockAvailable });
  });
  // Live price from the server's offer state (SWR shares the run screen's request): $97 only while the window is open.
  const plan = adDepartmentOffer(useLaunchOffer(upsellLine && n > 0).open);
  // Billed by Shopify: no $9 unlock, no price line. One link to the plans in the Shopify admin.
  const shopify = useShopifyBilling();
  if (n === 0) return null;

  return (
    <section ref={shownRef} className="space-y-4" aria-labelledby="locked-pack-title">
      <div className="flex flex-col gap-4 rounded-2xl border border-primary/30 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h3 id="locked-pack-title" tabIndex={-1} className="scroll-mt-56 flex items-center gap-2 text-lg font-semibold tracking-tight">
            <Lock className="size-4 text-primary" aria-hidden /> {n} more {n === 1 ? "ad is" : "ads are"} ready
          </h3>
          <p className="text-sm text-muted-foreground">
            Your free pack includes {freeAds ?? FREE_TRIAL_ADS} ads. {shopify ? "Choose a plan in Shopify to unlock the rest." : unlockAvailable ? `Unlock the other ${n} for ${usd(UNLOCK_PACK.priceCents)}, once. No subscription. You also get ${unlockPackCredits(isBfcmActive())} credits to make brand-new ads.` : "Any plan unlocks the rest."}
          </p>
          {upsellLine && !shopify && <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              Or keep them coming with {plan.name}: fresh ads from your website every week, and a coach that tells you what&apos;s working. {livePriceLine(plan)}.
            </p>
            <div className="sm:max-w-xs" onClickCapture={() => postOfferEvent("offer_clicked", { placement: "locked_pack", runId, offer: plan.body.key })}>
              <BillingActionButton endpoint="/api/ads-billing/checkout" body={{ ...plan.body, placement: "locked_bonus" }} label={liveCtaLabel(plan)} variant="outline" />
            </div>
          </div>}
        </div>
        {shopify && (
          <div className="w-full shrink-0 sm:w-60"><BillingActionButton endpoint="/api/ads-billing/checkout" body={{ kind: "plan", key: "starter", placement: "locked_bonus" }} label="Choose a plan in Shopify" /></div>
        )}
        {unlockAvailable && !shopify && (
          <div className="w-full shrink-0 sm:w-60" onClickCapture={() => postOfferEvent("offer_clicked", { placement: "locked_pack", runId, offer: UNLOCK_PACK.key })}>
            <BillingActionButton endpoint="/api/ads-billing/checkout" body={{ kind: "topup", key: UNLOCK_PACK.key, placement: "unlock_pack" }} label={UNLOCK_BUTTON_LABEL} />
          </div>
        )}
      </div>
      <p className="px-1 text-xs text-muted-foreground" data-proof-placement="unlock_pack">{proofQuoteLine(PROOF.max)} {PROOF.max.note}</p>
      <div className="grid items-start gap-x-5 gap-y-6 sm:grid-cols-2 lg:grid-cols-3">
        {ready.map((ad) => <LockedAdCard key={ad.id} ad={ad} />)}
      </div>
    </section>
  );
}
