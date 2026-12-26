"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowLeft, Globe } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useAdRun } from "@/hooks/useAdRun";
import { useAdsWorkspace } from "@/hooks/useAdsWorkspace";
import { useRunFunnelTracking } from "@/hooks/useRunFunnelTracking";
import { useOzzyRunSync } from "@/hooks/useOzzyRunSync";
import { RunCompanion } from "./run-companion";
import { currentProgressStep } from "@/lib/ads/run-progress-copy";
import { parsePackReturn, RETURN_PARAMS } from "@/lib/ads/pack-return";
import { checkoutReturnMessage, type CheckoutReturnState } from "@/lib/ads/plan-checkout";
import { CheckoutPendingRefresh } from "./checkout-pending-refresh";
import { RunThemCard, RunThemDialog } from "./run-them-offer";
import { PackReturnBanner } from "./pack-return-banner";
import { RunRetryForm } from "./run-retry-form";
import { FixBrandLink } from "./fix-brand-link";
import type { RunView } from "@/lib/ads/run-types";
import { AdGallery } from "./ad-gallery";
import { LaunchGuideCard } from "./launch-guide-card";
import { useFocusAd } from "./use-focus-ad";
import { ExtractionReview } from "./extraction-review";
import { GenerateMoreForm } from "./generate-more-form";
import { RunProgress } from "./run-progress";
import { useLaunchOffer } from "@/hooks/useLaunchOffer";
import { OfferNudge } from "./offer-nudge";
import { PlansLink, TrialUpsell } from "./trial-upsell";
import { UnlockPackNext } from "./unlock-pack-offer";
import { AutopilotOfferCard } from "./autopilot-offer-card";
import { BfcmOffer } from "./bfcm-offer";
import { rooferOfferStage, usesAutopilotOffer } from "@/lib/ads/roofer-offer";
import { LAUNCH_OFFER_MIN_READY } from "@/lib/ads/billing-config";
import { useShopifyBilling } from "@/components/shopify/billing-context";
import { ShopifyPlansCard } from "@/components/shopify/plans-card";
import { dismissedInSession, dismissInSession, noopSubscribe } from "@/lib/ads/offer-session";
import { freelancerValueLine, offerStateSettled, singleOfferMode, trialOfferStage } from "@/lib/ads/offer-value";
import { DownloadGateProvider } from "./download-gate";
import { InAppSave } from "./in-app-save";
import { GiftPackCard } from "@/components/growth/gift-pack-card";
import { bridgeVisible, pickBridgeAd } from "@/lib/studio/bridge";
import { StudioBridgeCard, StudioBridgeProvider } from "./studio-bridge";

/** Live run: extracting → review (30 s window) → generating → gallery. */
const readQuery = (): string => (typeof window === "undefined" ? "" : window.location.search);
const alwaysTrue = () => true;
const alwaysFalse = () => false;

/** `unlockCredit` = the $9 unlock counts toward the first Starter month (server: coupon set, never subscribed). */
/** `returnState` = what the server found when it checked the Stripe session on this page load (only set on a ?checkout=success return). */
export function RunScreen({ initial, packArm = null, unlockCredit = false, returnState }: { packArm?: import("@/lib/ads/pack-path").PackArm | null; initial: RunView; unlockCredit?: boolean; returnState?: CheckoutReturnState }) {
  const { data, mutate } = useAdRun(initial.id, initial);
  const { data: ws, mutate: mutateWs } = useAdsWorkspace();
  const recheckWs = useCallback(() => void mutateWs(), [mutateWs]);
  const refresh = useCallback(() => void mutate(), [mutate]);
  const run = data ?? initial;
  useRunFunnelTracking(run);
  useOzzyRunSync(run);
  const domain = run.extraction?.domain ?? new URL(run.url).hostname;
  const done = ["completed", "partial"].includes(run.status);
  const trialUnpaid = run.isTrial && ws !== undefined && !ws.isPaid;
  // The monthly "Ozzy made you a new ad" page (a nurture run: only locked fresh ads). Its email asks for the $9 unlock, so the
  // $9 is the one offer here (the trial-only offer logic below never runs for it: the run is not a trial).
  const freshUnpaid = !run.isTrial && run.ads.length > 0 && run.ads.every((a) => a.bonusKind === "fresh") && ws !== undefined && !ws.isPaid;
  const offer = useLaunchOffer(trialUnpaid || freshUnpaid);
  // Billed by Shopify: the plan cards below become one card that sends the owner to the Shopify admin.
  const shopifyBilled = Boolean(useShopifyBilling());
  const readyMain = run.ads.filter((a) => a.status === "ready" && !a.bonusKind).length;
  // The Launch Quarter window opens server-side at the 3rd ready ad: re-check eligibility as ads land.
  const refreshOffer = offer.refresh;
  const offerReached = trialUnpaid && readyMain >= LAUNCH_OFFER_MIN_READY && !offer.open;
  useEffect(() => {
    if (offerReached) void refreshOffer();
  }, [offerReached, readyMain, refreshOffer]);
  const lqKey = `launch_quarter:${run.id}`;
  const lqDismissedStored = useSyncExternalStore(noopSubscribe, () => dismissedInSession(lqKey), () => false);
  const [lqDismissedLocal, setLqDismissed] = useState(false);
  const dismissLaunch = useCallback(() => {
    dismissInSession(lqKey);
    setLqDismissed(true);
  }, [lqKey]);
  // The early nudge's X hides only the nudge: the plan cards and the $97 price stay.
  const nudgeKey = `early_offer:${run.id}`;
  const nudgeDismissedStored = useSyncExternalStore(noopSubscribe, () => dismissedInSession(nudgeKey), () => false);
  const [nudgeDismissedLocal, setNudgeDismissed] = useState(false);
  const dismissNudge = useCallback(() => {
    dismissInSession(nudgeKey);
    setNudgeDismissed(true);
  }, [nudgeKey]);
  // The query the page was opened with. Read once per visit: the Stripe return params are cleared from the address bar below,
  // and the page must keep acting on them (the editor opens, the banner shows) until the owner leaves or refreshes.
  const hydrated = useSyncExternalStore(noopSubscribe, alwaysTrue, alwaysFalse);
  const [landing] = useState(readQuery);
  const query = hydrated ? landing : "";
  const packReturn = parsePackReturn(query);
  const [returnClosed, setReturnClosed] = useState(false);
  // A banner is for one look: drop its params from the address bar so a refresh (or a shared link) does not show it again.
  // ?bought=unlock_pack stays as it was (its thank-you card below reads it).
  useEffect(() => {
    if (!parsePackReturn(landing)) return;
    const url = new URL(window.location.href);
    for (const k of RETURN_PARAMS) url.searchParams.delete(k);
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, [landing]);
  // The $9 unlock lands back here with ?bought=unlock_pack.
  const justUnlocked = new URLSearchParams(query).get("bought") === "unlock_pack";
  // "Your pack is unlocked" only when it really is: Stripe confirmed the payment on this load and no ad is still locked.
  // Otherwise a plain "still confirming" notice that re-checks by itself (never the thank-you beside blurred ads).
  const unlockPending = justUnlocked && returnState !== undefined && returnState !== "paid";
  const unlockConfirmed = justUnlocked && !unlockPending && !run.ads.some((a) => a.locked);
  // Back from buying the editor pass for one ad: open that ad's editor straight away (it is unlocked by now: this page synced the checkout).
  const qs = new URLSearchParams(query);
  const openEditAdId = qs.get("bought") === "editor_pass" ? qs.get("ad") : null;
  // Any other ?ad= (the Ad Plan's "See this ad"): scroll to that ad and highlight it. The editor stays shut.
  useFocusAd(qs.get("bought") === "editor_pass" ? null : qs.get("ad"), run.ads.length > 0);
  // Roofer workspaces lead with Growth Autopilot; "No thanks" hands over to the usual order (src/lib/ads/roofer-offer.ts).
  // While it is paused (AUTOPILOT_SELLING false) offer.autopilot/autopilotLaunch are always false (useLaunchOffer), so
  // roofers get the Ad Department launch offer first, then the $9 unlock.
  const roofer = usesAutopilotOffer(offer.trade);
  const apKey = `autopilot:${run.id}`;
  const apDeclinedStored = useSyncExternalStore(noopSubscribe, () => dismissedInSession(apKey), () => false);
  const [apDeclinedLocal, setApDeclined] = useState(false);
  const declineAutopilot = useCallback(() => {
    dismissInSession(apKey);
    setApDeclined(true);
  }, [apKey]);
  // Stage: Launch Quarter while open (and TrialUpsell not declined), then the $9 unlock while ads are locked. Plan cards stay either way.
  const stageArgs = { trialUnpaid, readyAds: readyMain, minReady: LAUNCH_OFFER_MIN_READY, launchOpen: offer.open, launchDismissed: lqDismissedStored || lqDismissedLocal, bonusLocked: Boolean(run.bonus?.locked) || (run.lockedAds ?? 0) > 0, unlockAvailable: offer.unlockPack };
  const stage = freshUnpaid ? (run.ads.some((a) => a.locked) && offer.unlockPack ? ("unlock_pack" as const) : ("none" as const)) : roofer ? rooferOfferStage({ ...stageArgs, autopilotAvailable: offer.autopilot, autopilotDeclined: apDeclinedStored || apDeclinedLocal }) : trialOfferStage(stageArgs);
  // Roofers see the $9 unlock only as the last step.
  const unlockNow = offer.unlockPack && (!roofer || stage === "unlock_pack");
  const offerOpen = stage === "launch_quarter";
  // ONE ask at a time on a finished free pack. While the $9 unlock is on sale it is that ask: it sits next to the locked ads
  // (LockedPackSection / BonusSection), and plans shrink to one small link. After buying it, only the thank-you shows.
  // No fixed buy bar (0 clicks in 30 days). After the download ONE pop-up asks if Ozzy should run the ads (run-them-offer.tsx,
  // founder 23 Dec: people take the free ads and never see what the plan does); the old "fresh ads" pop-up got 2 clicks in 46.
  const oneOffer = singleOfferMode({ trialUnpaid, done, unlockNow, justUnlocked });
  // Wait for the server's offer state before any offer UI renders or logs "shown" (else it reads closed on first paint).
  const offerReady = freshUnpaid ? offer.settled : offerStateSettled({ isTrial: run.isTrial, workspaceLoaded: ws !== undefined, isPaid: Boolean(ws?.isPaid), offerSettled: offer.settled });
  const runThem = offerReady && done && trialUnpaid && !shopifyBilled && !justUnlocked && !run.expired && readyMain > 0;
  // Ozzy Studio bridge: only once the ads are ready, rendered below the gallery and the upsell (flag studio_bridge).
  // Anchor above the offer: what their ready (viewable) ads would cost from a freelancer.
  const viewable = run.ads.filter((a) => a.status === "ready" && !a.locked);
  const valueLine = freelancerValueLine({ static: viewable.filter((a) => a.kind !== "motion").length, motion: viewable.filter((a) => a.kind === "motion").length });
  const bridgeOn = bridgeVisible({ flag: run.studio?.bridge === true, runStatus: run.status, readyAds: readyMain });
  const bridgeAd = bridgeOn ? pickBridgeAd(run.ads) : null;

  // Ozzy beside the steps only while ads are filling in; before that the progress block is the one status, and on the check screen there is none.
  const drawing = currentProgressStep(run) === "drawing";

  let body: React.ReactNode;
  if (run.status === "extracting") body = <RunProgress phase="extracting" domain={domain} since={run.createdAt} />;
  else if (run.status === "awaiting_confirm" && run.extraction) {
    body = <ExtractionReview key={`${run.retriesLeft}`} run={run} extraction={run.extraction} onChanged={refresh} />;
  } else if (run.status === "awaiting_confirm") body = <RunProgress phase="extracting" domain={domain} since={run.createdAt} />;
  else if (run.status === "queued" && run.ads.length === 0) body = <RunProgress phase="planning" domain={domain} since={run.confirmedAt ?? run.createdAt} />;
  else if ((run.status === "failed" || run.status === "canceled") && !run.ads.some((a) => a.status === "ready")) {
    // run.error is already plain copy (run-error.ts). Failures before confirm never use the free pack; after
    // confirm with 0 ready ads the engine gives it back (finalize.ts restoreTrialAfterFailure).
    const site = run.errorKind === "site";
    const packBack = run.isTrial && ws?.trialAvailable === true;
    body = (
      <Card className="mx-auto max-w-md bg-card/70 backdrop-blur">
        <CardHeader>
          <CardTitle>{site ? "We couldn't read this website" : "We couldn't finish your ads"}</CardTitle>
          <CardDescription>{run.error ?? "Something went wrong on our side. We refunded any credits we held for it."}</CardDescription>
          {packBack && <p className="text-sm font-medium text-primary">{run.confirmedAt ? "We gave your free pack back, so you can try again." : "Your free pack is still waiting."}</p>}
        </CardHeader>
        <CardContent><RunRetryForm url={run.url} runId={run.id} siteHint={site} /></CardContent>
        <CardFooter><Button asChild variant="ghost"><Link href="/ads/app">Back to home</Link></Button></CardFooter>
      </Card>
    );
  } else body = <AdGallery run={run} packArm={oneOffer && !shopifyBilled ? packArm : null} offerOpen={offerOpen && !oneOffer} remainingMs={offer.remainingMs} unlockPack={stage === "unlock_pack" || oneOffer} offerReady={offerReady} unlockAvailable={trialUnpaid && unlockNow} lockedUpsell={stage !== "autopilot" && !oneOffer} openEditAdId={openEditAdId} />;
  // Black Friday to Cyber Monday (server state, real deadline): the $9 unlock + bonus is the first step once the pack is
  // done, then annual prepay. While its $9 is on screen the older $9 card steps aside; the plan cards stay.
  const bfcm = offerReady && done && trialUnpaid && stage !== "autopilot" && !oneOffer && !justUnlocked ? offer.bfcm : null;
  const showEarlyOffer = offerReady && offerOpen && !done && run.ads.length > 0 && ["queued", "generating"].includes(run.status) && !(nudgeDismissedStored || nudgeDismissedLocal);
  // Plan offers after the pack: always a price they can take (server state), next to the Cyber Week card too.
  const plansOn = offerReady && done && trialUnpaid && stage !== "autopilot" && !oneOffer && !justUnlocked;
  const apDeclined = apDeclinedStored || apDeclinedLocal;
  // Growth Autopilot $97 first month: whenever the server says it is open (every trade, not just roofers).
  const apLaunchOn = plansOn && offer.autopilotLaunch && !apDeclined;
  const apLaunchCard = apLaunchOn && <AutopilotOfferCard runId={run.id} spotsLeft={offer.autopilotLaunchSpotsLeft} launch roofer={roofer} onDecline={declineAutopilot} />;

  return (
    <TooltipProvider>
      <StudioBridgeProvider enabled={bridgeOn}>
      <DownloadGateProvider isTrial={run.isTrial} isPaid={ws?.isPaid} emailVerified={ws?.emailVerified} recheck={recheckWs}>
      <InAppSave runId={run.id} />
      <div className="space-y-8">
        <div className="flex flex-col gap-3 border-b pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 space-y-1">
            <Link href="/ads/app" className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground">
              <ArrowLeft className="size-3.5" /> My ads
            </Link>
            <h1 className="truncate text-3xl font-semibold tracking-tight">{run.extraction?.brandName ?? domain}</h1>
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Globe className="size-3.5" /><span className="truncate">{domain}</span>
              {run.isTrial && <span className="rounded-full border bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">Free trial</span>}
            </p>
            {done && run.brandProfileId && <FixBrandLink brandProfileId={run.brandProfileId} />}
          </div>
          {drawing && <div className="w-full sm:max-w-md"><RunCompanion /></div>}
        </div>
        {unlockPending && returnState && <CheckoutPendingRefresh message={checkoutReturnMessage(returnState, false, "unlock_pack")} onTick={refresh} />}
        {packReturn && !returnClosed && <PackReturnBanner ret={packReturn} state={returnState} onClose={() => setReturnClosed(true)} />}
        <div id="pack-ads" className="scroll-mt-4">{body}</div>
        {done && readyMain > 0 && !run.expired && <LaunchGuideCard runId={run.id} ready={readyMain} goal={run.goal} resolvedGoal={run.resolvedGoal} url={run.url} />}
        {bfcm && <BfcmOffer state={bfcm} placement="bfcm_run" />}
        {offerReady && stage === "autopilot" && <AutopilotOfferCard runId={run.id} spotsLeft={offer.spotsLeft} launch={Boolean(offer.autopilotLaunch)} onDecline={declineAutopilot} />}
        {showEarlyOffer && <OfferNudge runId={run.id} ready={readyMain} bonus={run.bonus ?? null} remainingMs={offer.remainingMs} onDismiss={dismissNudge} valueLine={valueLine} />}
        {offerReady && done && trialUnpaid && unlockConfirmed && <UnlockPackNext couponReady={unlockCredit} adsLink={false} runId={run.id} />}
        {oneOffer && runThem && <RunThemCard runId={run.id} offerOpen={offer.open} remainingMs={offer.remainingMs} freeWeek={offer.weekTrial} />}
        {runThem && <RunThemDialog runId={run.id} ads={run.ads} offerOpen={offer.open} remainingMs={offer.remainingMs} openNow={qs.get("offer") === "run"} freeWeek={offer.weekTrial} declined={qs.get("declined") === "ad_department"} />}
        {offerReady && oneOffer && <PlansLink runId={run.id} />}
        {!offer.open && apLaunchCard}
        {plansOn && shopifyBilled && <ShopifyPlansCard />}
        {plansOn && !shopifyBilled && <TrialUpsell runId={run.id} bonus={run.bonus ?? null} offerOpen={offer.open} remainingMs={offer.remainingMs} onDecline={dismissLaunch} valueLine={valueLine} />}
        {offer.open && apLaunchCard}
        {done && ws?.isPaid && <GenerateMoreForm url={run.url} brandProfileId={run.brandProfileId} />}
        {bridgeOn && <StudioBridgeCard placement="run_card" data={{ runId: run.id, domain, bestAdId: bridgeAd?.id ?? null, hasLogo: Boolean(run.logoUrl), freeVideosLeft: run.studio?.freeVideosLeft ?? 0 }} />}
        {done && run.ads.length > 0 && <GiftPackCard />}
      </div>
      </DownloadGateProvider>
      </StudioBridgeProvider>
    </TooltipProvider>
  );
}
