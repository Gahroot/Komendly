"use client";

import { useState, useSyncExternalStore } from "react";
import { OZZY_DEPT_ONE_LINE, OZZY_OK_LINE, OZZY_SPEND_LINE } from "@/lib/ads/ozzy-offer";
import { DEPT_GETS } from "@/lib/ads/pricing-copy";
import Link from "next/link";
import { Check, ShieldCheck, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { BillingActionButton } from "@/app/ads/billing/_components/billing-action-button";
import { ADS_GUARANTEE, ADS_GUARANTEE_NAME, getPlan, LAUNCH_QUARTER_GUARANTEE } from "@/lib/ads/billing-config";
import type { BonusSummary } from "@/lib/ads/bonus-access";
import { postOfferEvent } from "@/lib/ads/offer-client";
import { dismissedInSession, dismissInSession, firstInSession, noopSubscribe, useShownWhenVisible } from "@/lib/ads/offer-session";
import { adDepartmentOffer, liveCtaLabel, livePriceLine, type LiveOffer } from "@/lib/ads/offer-value";
import { track } from "@/lib/analytics/track";
import { LaunchQuarterCard } from "./launch-quarter-card";
import { LQ_STUDIO_LINE } from "@/lib/studio/bridge";

const usd = (cents: number) => `$${(cents / 100).toFixed(0)}`;

/**
 * Menu upsell when the trial run is done: Starter fallback, Ozzy Ad Department recommended (first month $97 inside the
 * 72h window, value stack + live countdown), Agency anchor. "Shown" is recorded once per run per browser session, when the
 * cards are on screen. "No thanks" folds the menu into one line with the live price: a plan stays buyable.
 */
export function TrialUpsell({ runId, bonus, offerOpen, remainingMs, onDecline, valueLine = null }: { valueLine?: string | null; runId: string; bonus: BonusSummary | null; offerOpen: boolean; remainingMs: number | null; onDecline?: () => void }) {
  const stored = useSyncExternalStore(noopSubscribe, () => dismissedInSession(`trial_done:${runId}`), () => false);
  const [closed, setHidden] = useState(false);
  const folded = stored || closed;
  const open = offerOpen;
  const shownRef = useShownWhenVisible<HTMLElement>(!folded, () => {
    if (!firstInSession(`trial_done_shown:${runId}`)) return;
    track("upsell_view", { placement: "trial_done", launch_offer: open });
    postOfferEvent("upsell_shown", { placement: "trial_done", launchOffer: open, runId, locked: Boolean(bonus?.locked) });
  });

  const hero = getPlan("ad_department");
  const agency = getPlan("agency");
  const starter = getPlan("starter");
  if (!hero || !agency || !starter) return null;
  const live = adDepartmentOffer(open);
  if (folded) return <FoldedPlan offer={live} />;

  function decline() {
    track("upsell_declined", { placement: "trial_done" });
    postOfferEvent("upsell_declined", { placement: "trial_done", runId });
    dismissInSession(`trial_done:${runId}`);
    setHidden(true);
    onDecline?.();
  }

  const body = (kind: "plan" | "offer", key: string) => ({ kind, key, placement: "trial_upsell" as const });

  return (
    <section ref={shownRef} id="trial-upsell" className="scroll-mt-4 space-y-4" aria-labelledby="upsell-title">
      {valueLine && <p className="text-sm text-muted-foreground">{valueLine}</p>}
      <div className="space-y-1">
        <h2 id="upsell-title" className="text-2xl font-semibold tracking-tight">Your ads are ready. Want Ozzy to run them?</h2>
        <p className="text-sm text-muted-foreground">{OZZY_DEPT_ONE_LINE} {OZZY_OK_LINE} {OZZY_SPEND_LINE} Covered by {ADS_GUARANTEE_NAME}.</p>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Card className="order-2 md:order-none">
          <CardHeader>
            <CardTitle>{starter.name}</CardTitle>
            <CardDescription><span className="text-3xl font-semibold text-foreground">{usd(starter.priceCents)}</span> / month</CardDescription>
          </CardHeader>
          <CardContent><Highlights items={starter.highlights} /></CardContent>
          <CardFooter><BillingActionButton endpoint="/api/ads-billing/checkout" body={body("plan", "starter")} label={`Choose ${starter.name}`} variant="outline" /></CardFooter>
        </Card>

        {open ? (
          <LaunchQuarterCard placement="trial_done" bonus={bonus} remainingMs={remainingMs} runId={runId} className="order-first md:order-none md:-my-2" />
        ) : (
          <Card className="glow-primary order-first border-2 border-primary md:order-none md:-my-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">{hero.name}<Badge>Recommended</Badge></CardTitle>
              <CardDescription><span className="text-3xl font-semibold text-foreground">{usd(hero.priceCents)}</span> / month</CardDescription>
            </CardHeader>
            <CardContent><Highlights items={DEPT_GETS.slice(0, 5)} /></CardContent>
            <CardFooter><BillingActionButton endpoint="/api/ads-billing/checkout" body={{ ...live.body, placement: "trial_upsell" }} label={`Choose ${hero.name}`} /></CardFooter>
          </Card>
        )}

        <Card className="order-3 md:order-none">
          <CardHeader>
            <CardTitle>{agency.name}</CardTitle>
            <CardDescription><span className="text-3xl font-semibold text-foreground">{usd(agency.priceCents)}</span> / month · for agencies</CardDescription>
          </CardHeader>
          <CardContent><Highlights items={agency.highlights} /></CardContent>
          <CardFooter><BillingActionButton endpoint="/api/ads-billing/checkout" body={body("plan", "agency")} label={`Choose ${agency.name}`} variant="outline" /></CardFooter>
        </Card>
      </div>
      <p className="flex items-center justify-center gap-2 text-center text-sm text-muted-foreground">
        <ShieldCheck className="size-4 shrink-0 text-primary" aria-hidden />
        {open ? LAUNCH_QUARTER_GUARANTEE : ADS_GUARANTEE}
      </p>
      <p className="text-center text-sm">
        <Link href="/ads/billing" className="text-muted-foreground underline-offset-4 hover:underline">All plans and one-time credit packs</Link>
        <span className="text-muted-foreground"> · </span>
        <button type="button" onClick={decline} className="text-muted-foreground underline-offset-4 hover:underline">No thanks</button>
      </p>
    </section>
  );
}

function Highlights({ items }: { items: string[] }) {
  return <ul className="space-y-2 text-sm">{[...items, LQ_STUDIO_LINE].map((h) => <li key={h} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-primary" />{h}</li>)}</ul>;
}

/** After "No thanks": one line that still sells the plan at its live price. */
function FoldedPlan({ offer }: { offer: LiveOffer }) {
  return (
    <section aria-label="Plans" className="flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="space-y-0.5">
        <p className="font-semibold">{offer.name}</p>
        <p className="text-sm text-muted-foreground">{livePriceLine(offer)}. Fresh ads every week. Cancel anytime online.</p>
      </div>
      <div className="flex w-full shrink-0 flex-col items-stretch gap-1 sm:w-60">
        <BillingActionButton endpoint="/api/ads-billing/checkout" body={{ ...offer.body, placement: "trial_upsell" }} label={liveCtaLabel(offer)} variant="outline" />
        <Link href="/ads/billing" className="text-center text-xs text-muted-foreground underline-offset-4 hover:underline">See all plans</Link>
      </div>
    </section>
  );
}

/**
 * Phones (most visits come from Facebook on mobile): a small bar pinned to the bottom once the ads are ready, so the
 * offer is one tap away without scrolling past the gallery. Its X hides only the bar, for this run and session.
 */
export function OfferBuyBar({ runId, offer, line }: { runId: string; offer: LiveOffer; line?: string }) {
  const key = `buy_bar:${runId}`;
  const stored = useSyncExternalStore(noopSubscribe, () => dismissedInSession(key), () => true);
  const [closed, setClosed] = useState(false);
  const shownRef = useShownWhenVisible<HTMLDivElement>(!(stored || closed), () => {
    if (!firstInSession(`buy_bar_shown:${runId}`)) return;
    postOfferEvent("upsell_shown", { placement: "buy_bar", offer: offer.body.key, runId });
  });
  if (stored || closed) return null;
  function hide() {
    dismissInSession(key);
    setClosed(true);
    postOfferEvent("offer_dismissed", { placement: "buy_bar", runId });
  }
  return (
    <>
      <div aria-hidden className="h-24 md:hidden" />
      <div ref={shownRef} role="region" aria-label="Buy" className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-lg backdrop-blur md:hidden">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{offer.name}</p>
            <p className="truncate text-xs text-muted-foreground">{line ?? livePriceLine(offer)}</p>
          </div>
          <div className="w-36 shrink-0" onClickCapture={() => postOfferEvent("offer_clicked", { placement: "buy_bar", offer: offer.body.key, runId })}>
            <BillingActionButton endpoint="/api/ads-billing/checkout" body={{ ...offer.body, placement: "trial_upsell" }} label={liveCtaLabel(offer)} />
          </div>
          <button type="button" onClick={hide} aria-label="Hide" className="shrink-0 p-1 text-muted-foreground"><X className="size-4" /></button>
        </div>
      </div>
    </>
  );
}

/**
 * The ONE small plans link under a free pack that is selling the $9 unlock: the pack page asks for one thing at a time, and
 * anyone who wants monthly ads can still find the plans (and Cyber Week's yearly price) on the pricing page.
 */
export function PlansLink({ runId }: { runId: string }) {
  return (
    <p className="text-center text-sm text-muted-foreground">
      Want fresh ads every week?{" "}
      <Link href="/ads/pricing" className="font-medium text-foreground underline underline-offset-4" onClick={() => postOfferEvent("offer_clicked", { placement: "trial_done", runId, offer: "plans_link" })}>
        See the monthly plans
      </Link>
    </p>
  );
}
