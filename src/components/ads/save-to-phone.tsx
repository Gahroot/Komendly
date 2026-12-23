"use client";

import { useState } from "react";
import { Check, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { saveFileName } from "@/lib/ads/export-names";
import { notifyAdDownloaded } from "@/lib/ads/offer-session";
import type { AdAssetView } from "@/lib/ads/run-types";
import { useDownloadGate } from "./download-gate";
import { openInAppSave } from "./in-app-save";

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "video/mp4": "mp4" };

/**
 * Hands the picture to the phone's share sheet (Save Image, Instagram, Photos...) when the browser can share files.
 * Anything else (older browser, desktop, the file can't be read here) falls back to the normal download. Never throws.
 */
export async function saveToPhone(asset: Pick<AdAssetView, "downloadUrl" | "mime" | "ratio">, name: string): Promise<"shared" | "downloaded" | "cancelled"> {
  try {
    const probe = new File([""], name, { type: asset.mime });
    if (typeof navigator.canShare === "function" && navigator.canShare({ files: [probe] })) {
      const res = await fetch(asset.downloadUrl, { credentials: "same-origin" });
      if (!res.ok) throw new Error("fetch");
      const blob = await res.blob();
      const file = new File([blob], name, { type: blob.type || asset.mime });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file] });
        return "shared";
      }
    }
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
  }
  if (openInAppSave(asset.downloadUrl)) return "cancelled";
  window.location.assign(asset.downloadUrl);
  return "downloaded";
}

/** "Save to phone": same file as Download, but through the share sheet where the phone supports it. */
export function SaveToPhoneButton({ asset, headline, adNumber, runId, className = "" }: { asset: AdAssetView; headline: string; adNumber: number; runId?: string; className?: string }) {
  const gate = useDownloadGate();
  const [done, setDone] = useState(false);
  const click = async () => {
    if (gate.locked) return gate.open();
    const ext = EXT[asset.mime] ?? "png";
    const result = await saveToPhone(asset, saveFileName({ headline, ratio: asset.ratio, ext, adNumber }));
    if (result !== "cancelled") {
      notifyAdDownloaded(runId);
      setDone(true);
      setTimeout(() => setDone(false), 2500);
    }
  };
  return (
    <Button type="button" variant="outline" className={`h-auto min-h-11 w-full text-sm ${className}`} onClick={() => void click()} data-testid="ad-save-phone">
      {done ? <Check aria-hidden /> : <Smartphone aria-hidden />} {done ? "Done" : "Save to phone"}
    </Button>
  );
}
