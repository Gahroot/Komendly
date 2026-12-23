"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Download, RefreshCw, TimerOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AWARENESS_LEVELS, RATIOS, type Ratio } from "@/lib/ads/contracts";
import type { RunView } from "@/lib/ads/run-types";
import { track } from "@/lib/analytics/track";
import type { BonusSummary } from "@/lib/ads/bonus-access";
import { notifyAdDownloaded } from "@/lib/ads/offer-session";
import { buildingLine, downloadableCount, packHeadline, showStickyDownload } from "@/lib/ads/pack-download";
import { ratioLabel } from "@/lib/ads/run-labels";
import { cn } from "@/lib/utils";
import { BillingActionButton } from "@/app/ads/billing/_components/billing-action-button";
import { EXPIRED_LINE } from "@/lib/ads/pack-expiry";
import { UNLOCK_BUTTON_LABEL } from "@/lib/ads/run-labels";
import { UNLOCK_PACK } from "@/lib/ads/billing-config";
import { AdCard } from "./ad-card";
import { useDownloadGate } from "./download-gate";
import { FeatureProvider } from "./feature-ad";
import { BonusSection } from "./locked-bonus-section";
import { LockedPackSection } from "./locked-pack-section";
import { AdFailedCard } from "./ad-failed-card";
import { openLaunchGuide } from "./launch-guide-card";
import { packPath, type PackArm } from "@/lib/ads/pack-path";
import { PostNextCard } from "./post-next-card";
import { openSavePack, SavePackDialog } from "./save-pack-dialog";
import { AwarenessGroupHeader } from "./awareness-group-header";
import { AdSkeletonCard } from "./ad-skeleton-card";
import { MetaPublishDialog } from "./meta-publish-dialog";
import { GooglePublishDialog } from "./google-publish-dialog";
import { GoogleRunPanel } from "./google-publish-status";
import { useGoogleStatus } from "./google-steps/use-google-status";
import { packShortfall } from "@/lib/ads/pack-shortfall";
import { ShortPackCard } from "./short-pack-card";

/** True while the element is on screen (an IntersectionObserver; stays false where the browser has none or on the server). */
function useInView<T extends Element>(rootMargin = "0px"): [(el: T | null) => void, boolean] {
  const [el, setEl] = useState<T | null>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([entry]) => setInView(Boolean(entry?.isIntersecting)), { rootMargin });
    io.observe(el);
    return () => io.disconnect();
  }, [el, rootMargin]);
  return [setEl, inView];
}

/** The big "Download all" link: the whole pack as one ZIP. Same gate, tracking and download as ever; `placement` only labels the extra spot. */
export function DownloadAllLink({ runId, ready, className, placement }: { runId: string; ready: number; className?: string; placement?: string }) {
  const gate = useDownloadGate();
  return (
    <Button asChild size="lg" className={className}>
      <a href={`/api/ads/runs/${runId}/download`} onClick={(e) => {
        if (gate.locked) {
          e.preventDefault();
          return gate.open();
        }
        if (e.defaultPrevented) return; // in-app-save.tsx took it
        if (openSavePack({ runId })) return e.preventDefault(); // phones: pictures straight to the camera roll, not a ZIP
        track("ad_downloaded", { run_id: runId, scope: "all", ready, ...(placement ? { placement } : {}) });
        notifyAdDownloaded(runId);
      }}>
        <Download /> Download all
      </a>
    </Button>
  );
}

/**
 * Phones: "Download all" pinned to the bottom while the ads are on screen (not while the top button is, and not once the
 * grid has scrolled past, so it never covers what comes after). `stacked` = another fixed bar already sits at the bottom
 * (the buy bar): ride just above it instead of over it. Hidden off phones (the top button is always in view there).
 */
export function StickyDownloadBar({ runId, ready, visible, stacked = false }: { runId: string; ready: number; visible: boolean; stacked?: boolean }) {
  return (
    <div
      role="region"
      aria-label="Download your ads"
      aria-hidden={!visible}
      data-testid="sticky-download"
      className={cn(
        "fixed inset-x-0 z-30 border-t bg-background/95 px-3 pt-3 shadow-lg backdrop-blur transition duration-200 md:hidden",
        stacked ? "bottom-[calc(3.25rem+max(0.75rem,env(safe-area-inset-bottom)))] pb-3" : "bottom-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]",
        visible ? "translate-y-0 opacity-100" : "pointer-events-none invisible translate-y-full opacity-0",
      )}
    >
      <DownloadAllLink runId={runId} ready={ready} placement="sticky_bar" className="h-12 w-full text-base" />
    </div>
  );
}

/** One quiet row for the optional "set these up in your own ad account" tools. Draws nothing unless one of them is on for this account. */
function RunTheseAds({ runId, adIds }: { runId: string; adIds: string[] }) {
  const google = useGoogleStatus(runId);
  return (
    <section className="hidden space-y-3 rounded-2xl border bg-card/40 p-4 has-[button:enabled]:block" aria-labelledby="run-ads-title">
      <div className="space-y-1">
        <h3 id="run-ads-title" className="text-sm font-semibold">Run these ads</h3>
        <p className="text-sm text-muted-foreground">Want to set them up in your own ad account? Nothing goes live until you turn it on.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <MetaPublishDialog runId={runId} />
        {google.status?.available ? <GooglePublishDialog runId={runId} adIds={adIds} /> : null}
      </div>
    </section>
  );
}

/**
 * A free pack whose files the 35-day sweep removed: one plain line and one way forward, never a spinner. Only a buyer gets the
 * files back (a paid workspace's ads are re-created from the saved copy and design: run-view.ts queueRestore), so the $9 unlock
 * is offered only while the server says it is on sale; otherwise the way forward is a new pack.
 */
function ExpiredPack({ unlock }: { unlock: boolean }) {
  return (
    <div role="status" data-testid="pack-expired" className="space-y-3 rounded-2xl border bg-card/60 p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <TimerOff className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
        <div className="space-y-1">
          <p className="font-medium">{EXPIRED_LINE}</p>
          <p className="text-sm text-muted-foreground">{unlock ? `Unlock for $${UNLOCK_PACK.priceCents / 100} and we'll re-create your ads from the ones we already made. One payment, no subscription.` : "Make a new pack and you'll get fresh ads from your website."}</p>
        </div>
      </div>
      {unlock ? (
        <div className="sm:max-w-xs"><BillingActionButton endpoint="/api/ads-billing/checkout" body={{ kind: "topup", key: UNLOCK_PACK.key, placement: "unlock_pack" }} label={UNLOCK_BUTTON_LABEL} /></div>
      ) : (
        <Button asChild size="lg" className="h-12 w-full sm:w-auto"><Link href="/ads/app">Make a new pack</Link></Button>
      )}
    </div>
  );
}

export function AdGallery({ run, packArm = null, offerOpen = false, remainingMs = null, unlockPack = false, offerReady = true, unlockAvailable = false, lockedUpsell = true, openEditAdId = null, stickyStacked = false }: { run: RunView; packArm?: PackArm | null; offerOpen?: boolean; remainingMs?: number | null; unlockPack?: boolean; offerReady?: boolean; unlockAvailable?: boolean; lockedUpsell?: boolean; openEditAdId?: string | null; /** Another fixed bar (the buy bar) sits at the bottom of phones: the Download all bar rides above it. */ stickyStacked?: boolean }) {
  const ratios = RATIOS.filter((r) => run.ratios.includes(r));
  const [ratio, setRatio] = useState<Ratio>(ratios.includes("4:5") ? "4:5" : (ratios[0] ?? "4:5"));
  // Trial bonus ads (locked or unlocked) live in their own section; without them everything below is unchanged.
  const bonusAds = run.ads.filter((a) => a.bonusKind).sort((a, b) => a.index - b.index);
  const mainAds = bonusAds.length ? run.ads.filter((a) => !a.bonusKind) : run.ads;
  const bonus: BonusSummary | null = run.bonus ?? null;
  const ready = mainAds.filter((a) => a.status === "ready").length;
  // "Download all" needs at least one ad with a file (ads being re-created have none yet).
  const downloadableAds = downloadableCount(run.ads);
  const downloadable = downloadableAds > 0;
  const restoring = run.restoring ?? 0;
  // Ads a customer can open right now (locked ones are counted in their own sections).
  const readyOpen = mainAds.filter((a) => a.status === "ready" && !a.locked).length;
  const [topRef, topInView] = useInView<HTMLDivElement>();
  const [gridRef, gridInView] = useInView<HTMLDivElement>("0px 0px -96px 0px");
  // Monthly fresh-ad runs (kind "nurture") hold only their locked fresh ad: no main pack to count.
  const freshOnly = bonusAds.length > 0 && bonusAds.every((a) => a.bonusKind === "fresh");
  const total = freshOnly ? mainAds.length : run.staticCount + run.motionCount;
  const missing = Math.max(0, total - mainAds.length);
  const done = ["completed", "partial", "failed", "canceled"].includes(run.status);
  // The free files were swept (35 days): no cards, no spinners, no Download all.
  const expired = run.expired === true;
  const isFailed = (a: RunView["ads"][number]) => a.status === "failed_qc" || a.status === "failed";
  const rank = (a: RunView["ads"][number]) => (a.status === "ready" ? 0 : 1);
  // Trial ads past the free pack limit get their own locked section below the free ones.
  const packLocked = mainAds.filter((a) => a.locked && !isFailed(a)).sort((a, b) => a.index - b.index);
  const live = mainAds.filter((a) => !isFailed(a) && !a.locked).sort((a, b) => rank(a) - rank(b) || a.index - b.index);
  // Ozzy's picks (the same ranking as the "my favourite" email) float above the awareness groups.
  const picks = live.filter((a) => a.pick && a.status === "ready");
  const groups = AWARENESS_LEVELS.map((l) => [l, live.filter((a) => a.awareness === l && !picks.includes(a))] as const).filter(([, ads]) => ads.length > 0);
  const failed = mainAds.filter(isFailed).sort((a, b) => a.index - b.index);
  // Once the run ends, promised ads that never made it (failed QC, or never planned) get one plain line.
  const leftOut = done ? packShortfall({ total, ready, inProgress: mainAds.filter((a) => a.status !== "ready" && !isFailed(a)).length }) : 0;

  return (
    <FeatureProvider runId={run.id}>
    <section className="space-y-8">
      <div className="glass-float z-20 space-y-3 rounded-2xl p-4 sm:sticky sm:top-16 lg:top-4" data-testid="pack-hero">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-2">
            <h2 className="text-xl font-semibold tracking-tight">{packHeadline({ done, ready: readyOpen, expired })}</h2>
            {!done && total > 0 && <div className="flex items-center gap-3" aria-live="polite">
              <Progress value={total ? (ready / total) * 100 : 0} className="h-1.5 w-28" />
              <p className="text-sm tabular-nums text-muted-foreground">{buildingLine(ready, total)}</p>
            </div>}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            {ratios.length > 1 && (
              <Tabs value={ratio} onValueChange={(v) => setRatio(v as Ratio)}>
                <TabsList>
                  {ratios.map((r) => <TabsTrigger key={r} value={r}>{ratioLabel(r)}</TabsTrigger>)}
                </TabsList>
              </Tabs>
            )}
            {downloadable && (
              <div ref={topRef} className="w-full sm:w-auto">
                <DownloadAllLink runId={run.id} ready={ready} className="h-12 w-full text-base sm:min-w-48" />
              </div>
            )}
          </div>
        </div>
        {["completed", "partial"].includes(run.status) && ready > 0 && !expired && (
          <Button asChild variant="outline" className="h-auto min-h-11 w-full text-base sm:w-auto">
            <a href="#launch-guide" onClick={(e) => { e.preventDefault(); openLaunchGuide(run.id, "pack_header"); }}>How to run these on Facebook</a>
          </Button>
        )}
      </div>
      <SavePackDialog runId={run.id} hasVideo={run.ads.some((a) => a.kind === "motion" && a.status === "ready" && !a.locked)} />
      {!expired && <PostNextCard key={run.id} runId={run.id} path={packPath(packArm, run.isTrial && offerReady && unlockAvailable && done, run.ads)} />}
      {expired && <ExpiredPack unlock={offerReady && unlockAvailable} />}
      {restoring > 0 && (
        <div role="status" className="flex items-start gap-3 rounded-2xl border bg-primary/5 p-4 text-sm">
          <RefreshCw className="mt-0.5 size-4 shrink-0 animate-spin text-primary" />
          <p>
            <span className="font-medium">We&apos;re re-creating {restoring === 1 ? "1 of your ads" : `${restoring} of your ads`}.</span>{" "}
            They&apos;ll appear here shortly, usually within a few minutes. You don&apos;t need to do anything: this page updates by itself.
          </p>
        </div>
      )}
      {done && <GoogleRunPanel runId={run.id} />}
      {run.status === "failed" && <p className="text-sm text-destructive">{run.error ?? "We couldn't finish your ads. Unused credits were refunded."}</p>}
      {!expired && groups.length + picks.length > 0 && (
        <div ref={gridRef} className="space-y-8">
          {picks.length > 0 && (
            <div className="space-y-4" data-testid="ozzy-picks">
              <h3 className="text-base font-semibold tracking-tight">Ozzy&apos;s picks: start here</h3>
              <div className="grid grid-cols-2 items-start gap-x-3 gap-y-5 sm:gap-x-5 sm:gap-y-6 lg:grid-cols-3">
                {picks.map((ad) => <AdCard key={ad.id} ad={ad} ratio={ratio} runId={run.id} siteUrl={run.url} autoOpenEdit={ad.id === openEditAdId} />)}
              </div>
            </div>
          )}
          {groups.map(([level, ads]) => (
            <div key={level} className="space-y-4">
              <AwarenessGroupHeader level={level} count={ads.length} />
              <div className="grid grid-cols-2 items-start gap-x-3 gap-y-5 sm:gap-x-5 sm:gap-y-6 lg:grid-cols-3">
                {ads.map((ad) => <AdCard key={ad.id} ad={ad} ratio={ratio} runId={run.id} siteUrl={run.url} autoOpenEdit={ad.id === openEditAdId} />)}
              </div>
            </div>
          ))}
        </div>
      )}
      {offerReady && !expired && <LockedPackSection runId={run.id} ads={packLocked} unlockAvailable={unlockAvailable} freeAds={run.freeAds} upsellLine={lockedUpsell} />}
      {!expired && <BonusSection runId={run.id} ads={bonusAds} bonus={bonus} ratio={ratio} offerOpen={offerOpen} remainingMs={remainingMs} unlockPack={unlockPack} offerReady={offerReady} />}
      {!done && !expired && missing > 0 && (
        <div className="space-y-4">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">On the way · {missing}</p>
          <div className="grid grid-cols-2 items-start gap-x-3 gap-y-5 sm:gap-x-5 sm:gap-y-6 lg:grid-cols-3">
            {Array.from({ length: missing }, (_, i) => <AdSkeletonCard key={`s${i}`} ratio={ratio} label="Making this ad…" />)}
          </div>
        </div>
      )}
      {leftOut > 0 && !expired && <ShortPackCard run={run} shortBy={leftOut} />}
      {failed.length > 0 && !run.isTrial && (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">{failed.length} {failed.length === 1 ? "ad" : "ads"} held back</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{failed.map((ad) => <AdFailedCard key={ad.id} ad={ad} />)}</div>
        </div>
      )}
      {done && ready > 0 && !expired && <RunTheseAds runId={run.id} adIds={live.filter((a) => a.status === "ready").map((a) => a.id)} />}
      {showStickyDownload({ status: run.status, downloadable: downloadableAds }) && <StickyDownloadBar runId={run.id} ready={ready} visible={gridInView && !topInView} stacked={stickyStacked} />}
    </section>
    </FeatureProvider>
  );
}
