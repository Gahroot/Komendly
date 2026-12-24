"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { inAppBrowser } from "@/lib/ads/in-app-browser";
import { notifyAdDownloaded } from "@/lib/ads/offer-session";
import type { SaveItem } from "@/lib/ads/save-pack";
import { SaveScreen } from "./save-screen";

const OPEN_EVENT = "kmd:save-pack";
interface Ask { runId: string; adId?: string; ratio?: string }

/**
 * Call from any download button. True = this is a phone and the "Save your ads" screen opened instead (cancel the download).
 * False = a computer, or no screen on this page: let the normal download happen.
 */
export function openSavePack(ask: Ask): boolean {
  // Facebook's and Instagram's browsers have their own way out (in-app-save.tsx).
  const phone = !inAppBrowser(navigator.userAgent) && (window.matchMedia?.("(pointer: coarse)").matches ?? false);
  return phone && !window.dispatchEvent(new CustomEvent<Ask>(OPEN_EVENT, { detail: ask, cancelable: true }));
}

type Pack = { items: SaveItem[] };

/** Mounted once on a pack page. If the pictures can't be listed, the ZIP link is still there. */
export function SavePackDialog({ runId, hasVideo = false }: { runId: string; hasVideo?: boolean }) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [pack, setPack] = useState<Pack | "failed" | null>(null);
  useEffect(() => {
    let ctrl: AbortController | null = null;
    let cached: Pack | null = null;
    const onOpen = (e: Event) => {
      const detail = (e as CustomEvent<Ask>).detail;
      if (detail.runId !== runId) return;
      e.preventDefault();
      setAsk(detail);
      if (cached) { setPack(cached); return; }
      setPack(null);
      ctrl?.abort();
      const current = new AbortController();
      ctrl = current;
      void fetch(`/api/ads/runs/${runId}/save-pictures`, { signal: current.signal }).then(async (r) => {
        const d = (await r.json()) as Pack;
        if (current.signal.aborted) return;
        if (r.ok && d.items.length > 0) { cached = d; setPack(d); }
        else setPack("failed");
      }).catch(() => { if (!current.signal.aborted) setPack("failed"); });
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      ctrl?.abort();
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, [runId]);
  const saved = () => {
    setAsk(null);
    toast.success("Your ads are saved.", { duration: 1500 });
    notifyAdDownloaded(runId);
  };
  const zip = `/api/ads/runs/${runId}/download`;
  return (
    <Dialog open={ask !== null} onOpenChange={(o) => { if (!o) setAsk(null); }}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto bg-background! p-5 sm:max-w-md">
        <div className="space-y-1 pr-8">
          <DialogTitle>{ask?.adId ? "Save this ad" : "Save your ads"}</DialogTitle>
          <DialogDescription>Straight to your phone, no ZIP file.</DialogDescription>
        </div>
        {pack === null ? <p role="status" className="py-8 text-center text-sm text-muted-foreground">Opening your pictures…</p>
          : pack === "failed" ? <p role="alert" className="text-sm">We couldn&apos;t open your pictures here. You can still get them as a ZIP file below.</p>
          : <SaveScreen items={pack.items} runId={runId} adId={ask?.adId} startRatio={ask?.ratio} onSaved={saved} />}
        {pack !== null && !(ask?.adId && pack !== "failed") && (
          <a href={zip} onClick={() => { setAsk(null); notifyAdDownloaded(runId); }} className="inline-flex min-h-11 items-center justify-center text-sm font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground">{hasVideo ? "Get everything as a ZIP file, videos included" : "Get a ZIP file instead (best on a computer)"}</a>
        )}
      </DialogContent>
    </Dialog>
  );
}
