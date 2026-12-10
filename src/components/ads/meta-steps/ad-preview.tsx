"use client";

import { useState } from "react";
import { ChevronLeft, ChevronRight, ChevronUp, Play } from "lucide-react";
import { cn } from "@/lib/utils";
import type { MetaAdView, MetaPreviewMedia } from "@/lib/ads/meta/status-types";

type View = "feed" | "story";

/** Which views this ad can show: only the sizes the owner is publishing and the ad actually has. */
export function previewViews(ad: Pick<MetaAdView, "preview">, ratios: readonly string[]): View[] {
  const out: View[] = [];
  if (ad.preview.feed && (ratios.includes("4:5") || ratios.includes("1:1"))) out.push("feed");
  if (ad.preview.story && ratios.includes("9:16")) out.push("story");
  return out;
}

function Picture({ media, className }: { media: MetaPreviewMedia; className?: string }) {
  return (
    <div className={cn("relative", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={media.url} alt="" className="size-full object-cover" />
      {media.isVideo && <span aria-hidden className="absolute inset-0 grid place-items-center"><span className="grid size-12 place-items-center rounded-full bg-black/55 text-white"><Play className="size-5 fill-current" /></span></span>}
    </div>
  );
}

function Avatar({ name }: { name: string }) {
  return <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-[#e4e6eb] text-sm font-semibold text-[#1c1e21]">{name.trim().charAt(0).toUpperCase() || "•"}</span>;
}

/** A Facebook feed post: page, "Sponsored", the text, the picture, then the link strip with the button. Fixed light colours: it is Facebook's look, not ours. */
export function FeedMock({ ad, pageName, landingHost }: { ad: MetaAdView; pageName: string; landingHost: string | null }) {
  return (
    <div className="mx-auto w-full max-w-[340px] overflow-hidden rounded-xl border border-black/10 bg-white text-[#1c1e21] shadow-sm" data-testid="feed-preview">
      <div className="flex items-center gap-2 px-3 py-2.5">
        <Avatar name={pageName} />
        <div className="min-w-0">
          <p className="truncate text-[13px] font-semibold">{pageName}</p>
          <p className="text-[11px] text-[#65676b]">Sponsored</p>
        </div>
      </div>
      <p className="line-clamp-4 break-words px-3 pb-2 text-[13px] leading-snug">{ad.body ?? ad.headline}</p>
      {ad.preview.feed && <Picture media={ad.preview.feed} className="w-full bg-[#f0f2f5] [&>img]:h-auto" />}
      <div className="flex items-center gap-2 bg-[#f0f2f5] px-3 py-2">
        <div className="min-w-0 flex-1">
          {landingHost && <p className="truncate text-[11px] uppercase tracking-wide text-[#65676b]">{landingHost}</p>}
          <p className="truncate text-[13px] font-semibold">{ad.headline}</p>
        </div>
        <span className="shrink-0 rounded-md bg-[#e4e6eb] px-3 py-1.5 text-[13px] font-semibold">{ad.ctaLabel}</span>
      </div>
    </div>
  );
}

/** A Story or Reel: the picture fills the phone, page and "Sponsored" on top, the button at the bottom. */
export function StoryMock({ ad, pageName }: { ad: MetaAdView; pageName: string }) {
  return (
    <div className="relative mx-auto aspect-[9/16] w-full max-w-[220px] overflow-hidden rounded-2xl bg-black text-white shadow-sm" data-testid="story-preview">
      {ad.preview.story && <Picture media={ad.preview.story} className="absolute inset-0 [&>img]:absolute [&>img]:inset-0" />}
      <div className="absolute inset-x-0 top-0 flex items-center gap-2 bg-gradient-to-b from-black/60 to-transparent px-3 pb-6 pt-3">
        <span aria-hidden className="grid size-7 place-items-center rounded-full bg-white/90 text-xs font-semibold text-black">{pageName.trim().charAt(0).toUpperCase() || "•"}</span>
        <div className="min-w-0"><p className="truncate text-[12px] font-semibold">{pageName}</p><p className="text-[10px] text-white/80">Sponsored</p></div>
      </div>
      <div className="absolute inset-x-0 bottom-0 flex flex-col items-center gap-1 bg-gradient-to-t from-black/65 to-transparent px-3 pb-3 pt-8">
        <ChevronUp aria-hidden className="size-4 text-white/80" />
        <span className="rounded-full bg-white px-4 py-1.5 text-[12px] font-semibold text-black">{ad.ctaLabel}</span>
      </div>
    </div>
  );
}

/**
 * "How it will look": the chosen ads one at a time, as a Facebook feed post and as a Story, with the real picture, text and button.
 * A close idea, not a promise: Facebook and Instagram may crop the picture a little.
 */
export function AdPreview({ ads, ratios, pageName, landingHost }: { ads: MetaAdView[]; ratios: readonly string[]; pageName: string; landingHost: string | null }) {
  const [i, setI] = useState(0);
  const [pick, setPick] = useState<View | null>(null);
  const shown = ads.filter((a) => previewViews(a, ratios).length > 0);
  if (!shown.length) return null;
  const ad = shown[Math.min(i, shown.length - 1)]!;
  const views = previewViews(ad, ratios);
  const view: View = pick && views.includes(pick) ? pick : views[0]!;
  return (
    <section aria-label="How your ads will look" className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">How it will look</p>
        {views.length > 1 && (
          <div role="group" aria-label="Where it shows" className="inline-flex rounded-full border border-border p-0.5 text-xs">
            {views.map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => setPick(v)}
                className={cn("min-h-9 rounded-full px-3 font-medium", view === v ? "bg-primary text-primary-foreground" : "text-muted-foreground")}>
                {v === "feed" ? "Feed" : "Story"}
              </button>
            ))}
          </div>
        )}
      </div>
      {view === "feed" ? <FeedMock ad={ad} pageName={pageName} landingHost={landingHost} /> : <StoryMock ad={ad} pageName={pageName} />}
      {shown.length > 1 && (
        <div className="flex items-center justify-center gap-3 text-xs text-muted-foreground">
          <button type="button" aria-label="Previous ad" disabled={i === 0} onClick={() => setI(i - 1)} className="grid size-11 place-items-center rounded-full border border-border disabled:opacity-40"><ChevronLeft className="size-4" /></button>
          <span aria-live="polite">Ad {Math.min(i, shown.length - 1) + 1} of {shown.length}</span>
          <button type="button" aria-label="Next ad" disabled={i >= shown.length - 1} onClick={() => setI(i + 1)} className="grid size-11 place-items-center rounded-full border border-border disabled:opacity-40"><ChevronRight className="size-4" /></button>
        </div>
      )}
      <p className="text-center text-xs text-muted-foreground">A close idea of how it will look. Facebook and Instagram may crop the picture a little.</p>
    </section>
  );
}
