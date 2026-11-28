"use client";
/* eslint-disable @next/next/no-img-element -- presigned bucket URLs via redirect; next/image can't optimise them */
import { useState } from "react";
import { mutate } from "swr";
import { RefreshCw } from "lucide-react";
import type { AdAssetView } from "@/lib/ads/run-types";
import { retrySrc } from "@/lib/ads/media-retry";

const ASPECT: Record<string, string> = { "4:5": "aspect-[4/5]", "1:1": "aspect-square", "9:16": "aspect-[9/16]" };

/**
 * Whole creative at its true ratio (never cropped); videos use the ad's still as poster.
 * A load error (presigned URL expired while a video sat paused, or the file is gone) retries once through `?check=1`
 * (fresh URL + existence check that re-creates a lost file). If that fails too, a "re-creating" tile replaces the broken
 * media and the run view is refetched so the ad switches to its re-creating state.
 */
export function AdMedia({ asset, poster, alt, className = "" }: { asset: AdAssetView; poster?: string; alt: string; className?: string }) {
  const aspect = ASPECT[asset.ratio] ?? "aspect-square";
  const [fail, setFail] = useState<{ id: string; step: number }>({ id: asset.id, step: 0 });
  const step = fail.id === asset.id ? fail.step : 0;
  const onError = () => {
    setFail({ id: asset.id, step: step + 1 });
    if (step >= 1) void mutate((key) => typeof key === "string" && key.startsWith("/api/ads/runs/"));
  };
  if (step >= 2) {
    return (
      <div role="status" className={`${aspect} flex w-full flex-col items-center justify-center gap-2 bg-muted p-6 text-center text-sm text-muted-foreground ${className}`}>
        <RefreshCw className="size-4 animate-spin" />
        <span>We&apos;re re-creating this ad. It will appear here shortly.</span>
      </div>
    );
  }
  const src = retrySrc(asset.previewUrl, step);
  if (asset.mime.startsWith("video/")) {
    return <video key={src} src={src} poster={poster} controls playsInline preload="metadata" onError={onError} className={`${aspect} w-full bg-muted object-contain ${className}`} />;
  }
  return <img key={src} src={src} alt={alt} loading="lazy" onError={onError} className={`${aspect} w-full bg-muted object-contain ${className}`} />;
}
