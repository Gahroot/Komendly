"use client";

import { useEffect } from "react";

/** Id of an ad's card on the pack page (set on the card in ad-card.tsx). */
export const adElementId = (adId: string): string => `ad-${adId}`;
const RING = ["ring-4", "ring-[var(--studio-gold)]", "ring-offset-2", "ring-offset-background", "rounded-2xl"];

/**
 * Linked from the Ad Plan ("See this ad" -> /ads/runs/<id>?ad=<adId>): scroll that ad into view and give it a gold ring for a few
 * seconds. Never opens the editor (that is ?bought=editor_pass&ad=, handled elsewhere). `adId` null = nothing to do. The ads may
 * arrive a moment after the page, so look a few times, then give up quietly.
 */
export function useFocusAd(adId: string | null, ready: boolean): void {
  useEffect(() => {
    if (!adId || !ready) return;
    let tries = 0;
    let off: ReturnType<typeof setTimeout> | undefined;
    const find = setInterval(() => {
      const el = document.getElementById(adElementId(adId));
      if (!el && ++tries < 20) return;
      clearInterval(find);
      if (!el) return;
      const calm = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      el.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "center" });
      el.classList.add(...RING);
      off = setTimeout(() => el.classList.remove(...RING), 4000);
    }, 250);
    return () => {
      clearInterval(find);
      if (off) clearTimeout(off);
    };
  }, [adId, ready]);
}
