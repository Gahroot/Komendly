"use client";

import { useState } from "react";
import { Download, Film, Maximize2, Pencil, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Ratio } from "@/lib/ads/contracts";
import type { AdView } from "@/lib/ads/run-types";
import { notifyAdDownloaded } from "@/lib/ads/offer-session";
import { showEditButton } from "@/lib/ads/edit-panel-logic";
import { AdLightbox } from "./ad-lightbox";
import { CopyButtons } from "./copy-buttons";
import { SaveToPhoneButton } from "./save-to-phone";
import { useDownloadGate } from "./download-gate";
import { AdMedia } from "./ad-media";
import { EditAdPanel } from "./edit-ad-panel";
import { AdSkeletonCard } from "./ad-skeleton-card";
import { FeatureAdButton, FeaturedBadge } from "./feature-ad";
import { StudioBridgeAction } from "./studio-bridge";

/** Angle without a leading raw awareness enum (e.g. "problem_aware — ..."). */
function cleanAngle(angle: string): string {
  return angle.replace(/^\s*[a-z]+_[a-z_]+\s*[—–:-]+\s*/, "");
}

/** The ad's main text under the headline: three lines, then "Show more". */
function Caption({ body }: { body: string }) {
  const [more, setMore] = useState(false);
  return (
    <div>
      <p className={`whitespace-pre-line text-sm leading-snug text-muted-foreground ${more ? "" : "line-clamp-3"}`}>{body}</p>
      {body.length > 80 && (
        <button type="button" onClick={() => setMore((m) => !m)} className="inline-flex min-h-11 items-center text-sm font-medium text-primary hover:underline" aria-expanded={more}>
          {more ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}

const ACTION = "size-8 rounded-full border bg-background/85 shadow-sm backdrop-blur hover:bg-background";

/** Creative-first tile: the ad dominates; a labelled Download button always sits under it (the hover icons are extras only). */
export function AdCard({ ad, ratio, runId, siteUrl, autoOpenEdit = false }: { ad: AdView; ratio: Ratio; runId?: string; /** The pack's website, for "Copy my website link". */ siteUrl?: string | null; /** Open the Edit panel once on arrival (the buyer of the editor pass lands on the ad they were editing). */ autoOpenEdit?: boolean }) {
  const [open, setOpen] = useState(false);
  // Edit panel: opened from the card or from the full-size view (which closes first); remembers the size the customer was looking at.
  const [edit, setEdit] = useState<{ ratio: Ratio; source: "button" | "purchase" } | null>(autoOpenEdit && ad.editMode ? { ratio, source: "purchase" } : null);
  const gate = useDownloadGate();
  // Lost files being re-rendered (e.g. a pack unlocked after its files expired) read as "re-creating", never as empty.
  if (ad.restoring) return <AdSkeletonCard ratio={ratio} label="Re-creating…" />;
  if (ad.status !== "ready") return <AdSkeletonCard ratio={ratio} label={ad.status === "qc" ? "Almost ready…" : "Making this ad…"} />;
  const isMotion = ad.kind === "motion";
  const asset = isMotion ? ad.assets.find((a) => a.mime.startsWith("video/")) : (ad.assets.find((a) => a.ratio === ratio) ?? ad.assets[0]);
  // Ready but no file in the view yet (the server queues the re-render on this same request for paying workspaces).
  if (!asset) return <AdSkeletonCard ratio={ratio} label="Preparing…" />;
  const poster = isMotion ? ad.assets.find((a) => a.mime.startsWith("image/"))?.previewUrl : undefined;
  const view = { ...ad, angle: cleanAngle(ad.angle) };
  const canEdit = showEditButton(ad);
  return (
    <figure id={`ad-${ad.id}`} className="group scroll-mt-24 space-y-2.5">
      <div className="relative overflow-hidden rounded-2xl border bg-muted shadow-sm transition duration-200 ease-out group-hover:-translate-y-0.5 group-hover:shadow-md">
        {asset && (isMotion ? (
          <AdMedia asset={asset} poster={poster} alt={ad.headline} />
        ) : (
          <button type="button" onClick={() => setOpen(true)} className="block w-full cursor-zoom-in focus-visible:outline-none" aria-label={`View ${ad.headline} full size`}>
            <AdMedia asset={asset} alt={ad.headline} />
          </button>
        ))}
        {isMotion && (
          <span className="pointer-events-none absolute left-3 top-3 inline-flex items-center gap-1 rounded-full border bg-background/85 px-2 py-0.5 text-xs font-medium backdrop-blur">
            <Film className="size-3" /> Animated
          </span>
        )}
        <FeaturedBadge adId={ad.id} />
        {ad.pick && (
          <span data-testid="ozzy-pick" className="pointer-events-none absolute bottom-3 left-3 inline-flex items-center gap-1 rounded-full border bg-background/90 px-2.5 py-1 text-xs font-medium shadow-sm backdrop-blur">
            <Sparkles className="size-3 text-primary" aria-hidden /> Ozzy&apos;s pick, start here
          </span>
        )}
        <div className="absolute right-3 top-3 flex gap-1.5 transition duration-200 ease-out sm:translate-y-1 sm:opacity-0 sm:group-focus-within:translate-y-0 sm:group-focus-within:opacity-100 sm:group-hover:translate-y-0 sm:group-hover:opacity-100">
          <FeatureAdButton adId={ad.id} />
          {!isMotion && (
            <Button type="button" variant="ghost" size="icon" className={`${ACTION} hidden sm:inline-flex`} onClick={() => setOpen(true)} aria-label="View full size">
              <Maximize2 className="size-4" />
            </Button>
          )}
        </div>
      </div>
      <Button asChild variant="outline" className="h-11 w-full sm:h-9" data-testid="ad-download">
        <a href={asset.downloadUrl} onClick={(e) => {
          if (gate.locked) {
            e.preventDefault();
            return gate.open();
          }
          if (e.defaultPrevented) return; // the "open in Safari / Chrome" sheet took it (in-app-save.tsx)
          notifyAdDownloaded(runId);
        }} aria-label={`Download ${ad.headline}`}><Download aria-hidden /> {isMotion ? "Download video" : "Download"}</a>
      </Button>
      {!ad.locked && <SaveToPhoneButton asset={asset} adId={ad.id} runId={runId} />}
      <figcaption className="space-y-1 px-1">
        <p className="line-clamp-2 text-sm font-medium leading-snug">{ad.headline}</p>
        {ad.body?.trim() && <Caption body={ad.body.trim()} />}
        <p className="line-clamp-1 hidden text-xs text-muted-foreground sm:block">{view.angle}</p>
        {!ad.locked && <CopyButtons ad={ad} siteUrl={siteUrl} className="pt-1" />}
        {!ad.locked && canEdit && (
          <button type="button" onClick={() => setEdit({ ratio, source: "button" })} className="inline-flex min-h-11 items-center gap-1 rounded px-0.5 text-sm font-medium text-primary hover:underline" aria-label={`Edit ${ad.headline}`}>
            <Pencil className="size-3.5" aria-hidden /> Edit words &amp; colours
          </button>
        )}
        {!ad.locked && <StudioBridgeAction adId={ad.id} motion={isMotion} placement="ad_card" className="-ml-0.5" />}
      </figcaption>
      {!isMotion && open && (
        <AdLightbox ad={view} initialRatio={ratio} siteUrl={siteUrl} open={open} onOpenChange={setOpen} onEdit={canEdit ? (r) => { setOpen(false); setEdit({ ratio: r, source: "button" }); } : undefined} />
      )}
      {canEdit && edit && <EditAdPanel ad={ad} ratio={edit.ratio} source={edit.source} open onOpenChange={(o) => { if (!o) setEdit(null); }} />}
    </figure>
  );
}
