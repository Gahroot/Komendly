"use client";

import { useState } from "react";
import { Check, Copy, Download, Film, Maximize2, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Ratio } from "@/lib/ads/contracts";
import type { AdView } from "@/lib/ads/run-types";
import { adCopyText } from "@/lib/ads/launch-guide";
import { notifyAdDownloaded } from "@/lib/ads/offer-session";
import { showEditButton } from "@/lib/ads/edit-panel-logic";
import { AdLightbox } from "./ad-lightbox";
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

/** Clipboard API first; older phone browsers (or no permission) fall back to a hidden textarea + execCommand. */
async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through */ }
  try {
    const el = document.createElement("textarea");
    el.value = text;
    el.setAttribute("readonly", "");
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    el.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    el.remove();
    return ok;
  } catch { return false; }
}

/** "Copy text": primary text + headline, ready to paste into Meta from a phone. If copying fails, shows the text to select by hand. */
function CopyTextButton({ ad, extra }: { ad: Pick<AdView, "headline" | "body">; extra?: React.ReactNode }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const text = adCopyText(ad);
  const copy = async () => {
    const ok = await copyToClipboard(text);
    setState(ok ? "copied" : "failed");
    if (ok) setTimeout(() => setState("idle"), 2000);
  };
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button type="button" onClick={() => void copy()} className="-ml-0.5 inline-flex items-center gap-1 rounded px-0.5 text-xs font-medium text-primary hover:underline" aria-live="polite">
          {state === "copied" ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
          {state === "copied" ? "Copied" : "Copy text"}
        </button>
        {extra}
      </div>
      {state === "failed" && (
        <>
          <p className="text-xs text-muted-foreground">Couldn&apos;t copy. Press and hold the text to select it.</p>
          <textarea readOnly value={text} rows={4} className="w-full rounded-md border bg-background p-2 text-xs" onFocus={(e) => e.currentTarget.select()} />
        </>
      )}
    </div>
  );
}

const ACTION = "size-8 rounded-full border bg-background/85 shadow-sm backdrop-blur hover:bg-background";

/** Creative-first tile: the ad dominates; a labelled Download button always sits under it (the hover icons are extras only). */
export function AdCard({ ad, ratio, runId, autoOpenEdit = false }: { ad: AdView; ratio: Ratio; runId?: string; /** Open the Edit panel once on arrival (the buyer of the editor pass lands on the ad they were editing). */ autoOpenEdit?: boolean }) {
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
          notifyAdDownloaded(runId);
        }} aria-label={`Download ${ad.headline}`}><Download aria-hidden /> {isMotion ? "Download video" : "Download"}</a>
      </Button>
      <figcaption className="space-y-0.5 px-1">
        <p className="line-clamp-2 text-sm font-medium leading-snug">{ad.headline}</p>
        <p className="line-clamp-1 hidden text-xs text-muted-foreground sm:block">{view.angle}</p>
        {!ad.locked && (
          <CopyTextButton
            ad={ad}
            extra={canEdit && (
              <button type="button" onClick={() => setEdit({ ratio, source: "button" })} className="inline-flex items-center gap-1 rounded px-0.5 text-xs font-medium text-primary hover:underline" aria-label={`Edit ${ad.headline}`}>
                <Pencil className="size-3.5" aria-hidden /> Edit words &amp; colours
              </button>
            )}
          />
        )}
        {!ad.locked && <StudioBridgeAction adId={ad.id} motion={isMotion} placement="ad_card" className="-ml-0.5" />}
      </figcaption>
      {!isMotion && open && (
        <AdLightbox ad={view} initialRatio={ratio} open={open} onOpenChange={setOpen} onEdit={canEdit ? (r) => { setOpen(false); setEdit({ ratio: r, source: "button" }); } : undefined} />
      )}
      {canEdit && edit && <EditAdPanel ad={ad} ratio={edit.ratio} source={edit.source} open onOpenChange={(o) => { if (!o) setEdit(null); }} />}
    </figure>
  );
}
