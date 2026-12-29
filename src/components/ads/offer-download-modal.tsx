"use client";

import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { BillingActionButton } from "@/app/ads/billing/_components/billing-action-button";
import { FREE_TRIAL_ADS } from "@/lib/ads/bonus-access";
import { UNLOCK_PACK } from "@/lib/ads/billing-config";
import type { BonusSummary } from "@/lib/ads/bonus-access";
import { postOfferEvent } from "@/lib/ads/offer-client";
import { AD_DOWNLOADED_EVENT, modalShownForRun, modalShowsThisSession, recordModalShown } from "@/lib/ads/offer-session";
import { adDepartmentOffer, liveCtaLabel, livePriceLine, modalOfferState, shouldShowOfferModal, unlockPackCredits } from "@/lib/ads/offer-value";
import { isBfcmActive } from "@/lib/ads/bfcm";
import { AUTOPILOT_SELLING } from "@/lib/ads/public-offer";
import { LaunchQuarterCard, trackOfferView } from "./launch-quarter-card";
import { AutopilotOfferCard } from "./autopilot-offer-card";

/**
 * Peak intent: right after the first download of a finished trial, once per run and max one modal per session.
 * With ads past the free pack limit it leads with the $9 unlock (autopilot plan funnel fix 2), even after the Launch window.
 * Roofer workspaces (src/lib/ads/roofer-offer.ts) pass `autopilot` while Growth Autopilot is their offer: it leads instead,
 * and the caller passes unlockAvailable only once it's the $9 stage. `autopilotLaunch` = the server says the $97 Growth
 * Autopilot month is open: it shows when there is nothing to unlock and the Ad Department window is closed.
 * The once-per-run cap is per offer state, so a purchase (e.g. the $9 unlock) lets the next offer show once.
 * While Growth Autopilot is paused (AUTOPILOT_SELLING false) both Autopilot props are ignored: the DIY order applies.
 */
export function OfferDownloadModal({ runId, bonus, offerOpen, remainingMs, lockedAds = 0, unlockAvailable = false, freeAds = null, autopilot: autopilotProp = null, autopilotLaunch: autopilotLaunchProp = null, bfcmActive }: { runId: string; bonus: BonusSummary | null; offerOpen: boolean; remainingMs: number | null; lockedAds?: number; unlockAvailable?: boolean; freeAds?: number | null; autopilot?: { spotsLeft: number | null; launch?: boolean; onDecline: () => void } | null; autopilotLaunch?: { spotsLeft: number | null } | null; bfcmActive?: boolean }) {
  const [open, setOpen] = useState(false);
  const autopilot = AUTOPILOT_SELLING ? autopilotProp : null;
  const autopilotLaunch = AUTOPILOT_SELLING ? autopilotLaunchProp : null;
  const state = modalOfferState({ autopilotLead: autopilot !== null, lockedAds, unlockAvailable, launchOpen: offerOpen, autopilotLaunch: autopilotLaunch !== null });
  const autopilotFirst = state === "autopilot";
  const unlockFirst = state === "unlock";
  const credits = unlockPackCredits(bfcmActive ?? isBfcmActive());
  const plan = adDepartmentOffer(offerOpen);
  useEffect(() => {
    let timer: number | undefined;
    function onDownload() {
      if (!shouldShowOfferModal({ shownForRun: modalShownForRun(runId, state), shownThisSession: modalShowsThisSession(state), offerOpen: state !== "none" })) return;
      recordModalShown(runId, state);
      // Let the browser start the download first.
      timer = window.setTimeout(() => {
        setOpen(true);
        trackOfferView("post_download");
        postOfferEvent("offer_modal_shown", { placement: "post_download", runId, locked: Boolean(bonus?.locked), lockedAds, unlockPack: unlockFirst, state, ...(autopilotFirst ? { offer: "autopilot" } : {}) });
      }, 1200);
    }
    window.addEventListener(AD_DOWNLOADED_EVENT, onDownload);
    return () => {
      window.removeEventListener(AD_DOWNLOADED_EVENT, onDownload);
      if (timer) window.clearTimeout(timer);
    };
  }, [runId, state, bonus?.locked, lockedAds, unlockFirst, autopilotFirst]);

  function onOpenChange(next: boolean) {
    if (!next) postOfferEvent("offer_dismissed", { placement: "post_download", runId });
    setOpen(next);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[95dvh] overflow-y-auto rounded-3xl sm:max-w-md">
        {autopilot && autopilotFirst ? (
          <>
            <DialogTitle className="sr-only">We run your ads for you: founding offer</DialogTitle>
            <DialogDescription className="sr-only">Ozzy&apos;s team runs your Facebook and Instagram lead ads for you.</DialogDescription>
            <AutopilotOfferCard bare runId={runId} placement="post_download" spotsLeft={autopilot.spotsLeft} launch={autopilot.launch} onDecline={() => { autopilot.onDecline(); setOpen(false); }} />
          </>
        ) : unlockFirst ? (
          <>
            <DialogTitle>Downloaded your {freeAds ?? FREE_TRIAL_ADS} free ads. {lockedAds} more {lockedAds === 1 ? "is" : "are"} ready.</DialogTitle>
            <DialogDescription>
              Unlock the other {lockedAds} for ${UNLOCK_PACK.priceCents / 100}, once. No subscription. You also get {credits} credits to make brand-new ads.
            </DialogDescription>
            <div onClickCapture={() => postOfferEvent("offer_clicked", { placement: "post_download", runId, offer: UNLOCK_PACK.key })}>
              <BillingActionButton endpoint="/api/ads-billing/checkout" body={{ kind: "topup", key: UNLOCK_PACK.key, placement: "post_download" }} label={`Unlock all ${lockedAds} for $${UNLOCK_PACK.priceCents / 100}`} />
            </div>
            {offerOpen ? (
              <>
                <p className="text-sm text-muted-foreground">Or keep them coming. Get fresh ads from your website every week. A coach tells you what&apos;s working.</p>
                <LaunchQuarterCard placement="post_download" bonus={bonus} remainingMs={remainingMs} runId={runId} />
              </>
            ) : (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">Or keep them coming. {plan.name} gets you fresh ads from your website every week. A coach tells you what&apos;s working. {livePriceLine(plan)}.</p>
                <div onClickCapture={() => postOfferEvent("offer_clicked", { placement: "post_download", runId, offer: plan.body.key })}>
                  <BillingActionButton endpoint="/api/ads-billing/checkout" body={{ ...plan.body, placement: "post_download" }} label={liveCtaLabel(plan)} variant="outline" />
                </div>
              </div>
            )}
          </>
        ) : state === "autopilot_launch" && autopilotLaunch ? (
          <>
            <DialogTitle className="sr-only">We run your ads for you: founding offer</DialogTitle>
            <DialogDescription className="sr-only">Ozzy&apos;s team runs your Facebook and Instagram lead ads for you.</DialogDescription>
            <AutopilotOfferCard bare roofer={false} runId={runId} placement="post_download" spotsLeft={autopilotLaunch.spotsLeft} launch onDecline={() => setOpen(false)} />
          </>
        ) : (
          <>
            <DialogTitle>Downloaded. Want fresh ads every week?</DialogTitle>
            <DialogDescription>
              With Ozzy Ad Department you get fresh ads from your own website every week and a coach for what&apos;s working. Ozzy sets the ones you pick up in your own Facebook ad account when you say OK.{bonus?.locked ? " It also unlocks your bonus ads now." : ""}
            </DialogDescription>
            <LaunchQuarterCard placement="post_download" bonus={bonus} remainingMs={remainingMs} runId={runId} />
          </>
        )}
        <button type="button" onClick={() => onOpenChange(false)} className="text-sm text-muted-foreground underline-offset-4 hover:underline">Not now</button>
      </DialogContent>
    </Dialog>
  );
}
