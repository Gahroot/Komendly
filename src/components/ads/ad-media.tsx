"use client";
/* eslint-disable @next/next/no-img-element -- presigned bucket URLs via redirect; next/image can't optimise them */
import { useCallback, useEffect, useState } from "react";
import { mutate } from "swr";
import { RefreshCw } from "lucide-react";
import type { AdAssetView } from "@/lib/ads/run-types";
import { nextPreviewStep, PREVIEW_RETRY_DELAYS_MS, retrySrc } from "@/lib/ads/media-retry";

const ASPECT: Record<string, string> = { "4:5": "aspect-[4/5]", "1:1": "aspect-square", "9:16": "aspect-[9/16]" };

/** "Ozzy is drawing this one": shown wherever an ad image isn't (yet) loaded. `compact` = icon only (small thumbnails). */
export function OzzyDrawing({ compact = false, label = "Ozzy is drawing this one" }: { compact?: boolean; label?: string }) {
  return (
    <span role="status" aria-label={label} className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-muted p-3 text-center text-xs text-muted-foreground">
      <img src="/brand/ozzy-creator-focused.png" alt="" aria-hidden width={48} height={48} className={`${compact ? "size-7" : "size-12"} animate-pulse [image-rendering:pixelated]`} />
      {!compact && <span>{label}</span>}
    </span>
  );
}

/**
 * Every ad preview image goes through this: never a broken-image icon. The <img> stays invisible until it has really
 * loaded, with the Ozzy placeholder underneath. A failed load (file not stored yet, expired presigned URL, 403/404, a
 * cached miss) retries in the background with a fresh URL (`retrySrc`, delays in PREVIEW_RETRY_DELAYS_MS); after the
 * budget the placeholder simply stays. `src = null` (no asset row yet) shows the placeholder only.
 * `className` sizes the box (give it an aspect or size); `imgClassName` styles the image (object-fit, blur...).
 */
export function PreviewImage({ src, alt = "", className = "", imgClassName = "object-cover", compact = false, label, onFail, style }: {
  src: string | null | undefined;
  style?: React.CSSProperties;
  alt?: string;
  className?: string;
  imgClassName?: string;
  compact?: boolean;
  label?: string;
  /** Called on every failed load with the step that failed (0 = first load). */
  onFail?: (step: number) => void;
}) {
  const key = src ?? "";
  const [st, setSt] = useState({ key, step: 0, loaded: false, waiting: false });
  const s = st.key === key ? st : { key, step: 0, loaded: false, waiting: false };
  const gaveUp = s.step > PREVIEW_RETRY_DELAYS_MS.length;
  useEffect(() => {
    if (!s.waiting) return;
    const next = nextPreviewStep(s.step);
    if (!next.retry) return;
    const t = setTimeout(() => setSt({ key, step: next.step, loaded: false, waiting: false }), next.delayMs);
    return () => clearTimeout(t);
  }, [s.waiting, s.step, key]);
  const fail = useCallback(() => {
    const at = s.step;
    onFail?.(at);
    setSt((cur) => {
      const c = cur.key === key ? cur : { key, step: 0, loaded: false, waiting: false };
      if (c.step !== at || c.waiting) return cur; // this failure was already handled (onError + mount check)
      return nextPreviewStep(at).retry ? { ...c, loaded: false, waiting: true } : { ...c, step: at + 1, loaded: false, waiting: false };
    });
  }, [onFail, s.step, key]);
  // An <img> that finished (or failed) before hydration never fires React's onLoad/onError: read its state on mount.
  const ref = useCallback((el: HTMLImageElement | null) => {
    if (!el || !el.complete) return;
    if (el.naturalWidth > 0) setSt((cur) => (cur.key === key && !cur.loaded ? { ...cur, loaded: true } : cur));
    else if (el.currentSrc) fail();
  }, [key, fail]);
  const showImg = Boolean(src) && !s.waiting && !gaveUp;
  const url = src ? retrySrc(src, s.step) : null;
  return (
    <span className={`${/\babsolute\b/.test(className) ? "" : "relative "}block overflow-hidden bg-muted ${className}`} style={style}>
      {!s.loaded && <OzzyDrawing compact={compact} label={label} />}
      {showImg && url && (
        <img
          key={url}
          ref={ref}
          src={url}
          alt={alt}
          loading="lazy"
          onLoad={() => setSt((cur) => (cur.key === key ? { ...cur, loaded: true } : cur))}
          onError={fail}
          className={`absolute inset-0 size-full transition-opacity duration-300 ${s.loaded ? "opacity-100" : "opacity-0"} ${imgClassName}`}
        />
      )}
    </span>
  );
}

/**
 * Whole creative at its true ratio (never cropped); videos use the ad's still as poster.
 * Images: PreviewImage (placeholder until loaded, background retries through `?check=1`, which re-creates a lost
 * file). From the second failure the run view is refetched so a lost file switches the ad to its re-creating state.
 * Videos: a load error retries once through `?check=1`; if that fails too, a "re-creating" tile replaces the player.
 */
export function AdMedia({ asset, poster, alt, className = "" }: { asset: AdAssetView; poster?: string; alt: string; className?: string }) {
  const aspect = ASPECT[asset.ratio] ?? "aspect-square";
  const [fail, setFail] = useState<{ id: string; step: number }>({ id: asset.id, step: 0 });
  const step = fail.id === asset.id ? fail.step : 0;
  const refetchRun = () => void mutate((key) => typeof key === "string" && key.startsWith("/api/ads/runs/"));
  if (!asset.mime.startsWith("video/")) {
    return <PreviewImage key={asset.previewUrl} src={asset.previewUrl} alt={alt} label="Loading your ad" className={`${aspect} w-full ${className}`} imgClassName="object-contain" onFail={(s) => { if (s >= 1) refetchRun(); }} />;
  }
  if (step >= 2) {
    return (
      <div role="status" className={`${aspect} flex w-full flex-col items-center justify-center gap-2 bg-muted p-6 text-center text-sm text-muted-foreground ${className}`}>
        <RefreshCw className="size-4 animate-spin" />
        <span>We&apos;re re-creating this ad. It will appear here shortly.</span>
      </div>
    );
  }
  const src = retrySrc(asset.previewUrl, step);
  const onError = () => {
    setFail({ id: asset.id, step: step + 1 });
    if (step >= 1) refetchRun();
  };
  return <video key={src} src={src} poster={poster} controls playsInline preload="metadata" onError={onError} className={`${aspect} w-full bg-muted object-contain ${className}`} />;
}
