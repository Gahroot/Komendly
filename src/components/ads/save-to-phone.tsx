"use client";

import { Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { notifyAdDownloaded } from "@/lib/ads/offer-session";
import type { AdAssetView } from "@/lib/ads/run-types";
import { useDownloadGate } from "./download-gate";
import { openInAppSave } from "./in-app-save";
import { openSavePack } from "./save-pack-dialog";

/** "Save to phone": the way out of Facebook's browser when they are in it, else the save screen for this one ad (videos and computers download). */
export function SaveToPhoneButton({ asset, adId, runId, className = "" }: { asset: AdAssetView; adId: string; runId?: string; className?: string }) {
  const gate = useDownloadGate();
  const click = () => {
    if (gate.locked) return gate.open();
    if (openInAppSave(asset.downloadUrl)) return;
    if (runId && asset.mime.startsWith("image/") && openSavePack({ runId, adId, ratio: asset.ratio })) return;
    window.location.assign(asset.downloadUrl);
    notifyAdDownloaded(runId);
  };
  return (
    <Button type="button" variant="outline" className={`h-auto min-h-11 w-full text-sm ${className}`} onClick={click} data-testid="ad-save-phone">
      <Smartphone aria-hidden /> Save to phone
    </Button>
  );
}
