"use client";

import { EditPassOption } from "./edit-pass-option";
import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Lock, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { BillingActionButton } from "@/app/ads/billing/_components/billing-action-button";
import { ADS_GUARANTEE, getPlan, UNLOCK_PACK } from "@/lib/ads/billing-config";
import { bonusLabel, type BonusSummary } from "@/lib/ads/bonus-access";
import { postOfferEvent } from "@/lib/ads/offer-client";
import { dismissedInSession, dismissInSession, firstInSession, noopSubscribe, useShownWhenVisible } from "@/lib/ads/offer-session";
import { unlockPackCredits } from "@/lib/ads/offer-value";
import { isBfcmActive } from "@/lib/ads/bfcm";
import { trackOfferView } from "./launch-quarter-card";
import { UNLOCK_BUTTON_LABEL } from "@/lib/ads/run-labels";

const usd = (cents: number) => `$${(cents / 100).toFixed(0)}`;

/** $9 downsell on a trial run: shown only after the Launch Quarter is dismissed or closed, while bonus ads are locked. */
export function UnlockPackCard({ runId, bonus, bfcmActive }: { runId: string; bonus: BonusSummary; bfcmActive?: boolean }) {
  const key = `unlock_pack:${runId}`;
  const stored = useSyncExternalStore(noopSubscribe, () => dismissedInSession(key), () => true);
  const [closed, setClosed] = useState(false);
  const hidden = stored || closed;
  const shownRef = useShownWhenVisible<HTMLElement>(!hidden, () => {
    if (!firstInSession(`unlock_pack_shown:${runId}`)) return;
    trackOfferView("unlock_pack");
    postOfferEvent("downsell_shown", { placement: "unlock_pack", offer: UNLOCK_PACK.key, runId });
  });
  // Same number the checkout grants (10 during Cyber Week, else 3).
  const credits = unlockPackCredits(bfcmActive ?? isBfcmActive());
  if (hidden) return null;

  function dismiss() {
    dismissInSession(key);
    setClosed(true);
    postOfferEvent("offer_dismissed", { placement: "unlock_pack", runId });
  }

  return (
    <aside ref={shownRef} className="relative rounded-2xl border border-primary/30 bg-primary/5 p-4 sm:p-5" aria-label="Unlock this pack">
      <Button type="button" variant="ghost" size="icon" className="absolute right-2 top-2 size-7" onClick={dismiss} aria-label="Hide">
        <X className="size-4" />
      </Button>
      <div className="flex flex-col gap-4 pr-8 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="flex items-center gap-2 text-sm font-semibold"><Lock className="size-4 text-primary" aria-hidden /> Your {bonusLabel(bonus)} {bonus.stories + bonus.videos + (bonus.fresh ?? 0) === 1 ? "is" : "are"} waiting</p>
          <p className="text-sm text-muted-foreground">Unlock your bonus ads for {usd(UNLOCK_PACK.priceCents)}, once. You also get {credits} credits for {credits} brand-new ads. No subscription.</p>
        </div>
        <div className="w-full shrink-0 sm:w-56" onClickCapture={() => postOfferEvent("offer_clicked", { placement: "unlock_pack", offer: UNLOCK_PACK.key, runId })}>
          <BillingActionButton endpoint="/api/ads-billing/checkout" body={{ kind: "topup", key: UNLOCK_PACK.key, placement: "unlock_pack" }} label={UNLOCK_BUTTON_LABEL} />
        </div>
      </div>
    </aside>
  );
}

/**
 * Success view after the $9 unlock. First: your ads are unlocked and where to get them (primary button). Then, quieter, the next
 * step: Starter with the $9 taken off the first month. `#pack-ads` is the anchor on the ads list in run-screen.tsx.
 */
export function UnlockPackNext({ couponReady, adsLink = true, runId }: { couponReady: boolean; adsLink?: boolean; runId?: string }) {
  const starter = getPlan("starter");
  useEffect(() => {
    if (!firstInSession("unlock_pack_next_shown")) return;
    trackOfferView("unlock_pack_next");
    postOfferEvent("upsell_shown", { placement: "unlock_pack_next", credited: couponReady });
  }, [couponReady]);
  const first = starter ? starter.priceCents - (couponReady ? UNLOCK_PACK.priceCents : 0) : 0;
  return (
    <Card className="glow-primary border-2 border-primary" role="status" aria-label="Your pack is unlocked">
      <CardHeader>
        <CardDescription className="flex items-center gap-2"><Sparkles className="size-4 text-primary" aria-hidden /> Payment received. Thank you.</CardDescription>
        <CardTitle className="text-2xl">Your pack is unlocked. Download your ads below.</CardTitle>
      </CardHeader>
      <CardFooter className="flex flex-col items-stretch gap-3">
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button asChild size="lg"><a href="#pack-ads">Go to my ads</a></Button>
          {adsLink && <Button asChild variant="outline"><Link href="/ads/app">See my unlocked ads</Link></Button>}
        </div>
      </CardFooter>
      {starter && (
        <CardContent className="space-y-2 border-t pt-4 text-sm text-muted-foreground">
          <p className="font-medium text-foreground">Want ads like these every month?</p>
          <p>
            {starter.name} gives you {starter.monthlyCredits} fresh ads a month, in every size.
            {couponReady ? ` Your ${usd(UNLOCK_PACK.priceCents)} counts toward it: your first month is ${usd(first)} instead of ${usd(starter.priceCents)}.` : ` ${usd(starter.priceCents)} a month, cancel anytime.`}
          </p>
          <p className="text-xs">{ADS_GUARANTEE}</p>
          <div className="max-w-xs">
            <BillingActionButton endpoint="/api/ads-billing/checkout" body={{ kind: "plan", key: starter.key, placement: "unlock_pack_next" }} label={`Start ${starter.name} for ${usd(first)}`} variant="outline" />
          </div>
          <EditPassOption runId={runId} placement="unlock_pack_next" />
        </CardContent>
      )}
    </Card>
  );
}
