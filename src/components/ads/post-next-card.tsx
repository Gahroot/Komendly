"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { launchGuideSteps } from "@/lib/ads/launch-guide";
import { AD_DOWNLOADED_EVENT, noopSubscribe, postNextState, setPostNextState } from "@/lib/ads/offer-session";
import { openLaunchGuide } from "./launch-guide-card";

/** The 3 guide steps shown on the card: their titles come from the guide, so the two never drift apart. */
const CARD_STEP_IDS = ["manager", "budget", "ads"] as const;
export function postNextSteps(): string[] {
  const steps = launchGuideSteps();
  return CARD_STEP_IDS.map((id) => steps.find((s) => s.id === id)?.title).filter((t): t is string => Boolean(t));
}

/**
 * After the first download on the pack page: one plain card that says what to do next and opens the guide. Inline, no
 * price and no sales ask. Dismissible; remembered per run in this browser (so it is not nagging on every visit).
 */
export function PostNextCard({ runId }: { runId: string }) {
  const stored = useSyncExternalStore(noopSubscribe, () => postNextState(runId), () => null);
  const [local, setLocal] = useState<"open" | "closed" | null>(null);
  const state = local ?? stored;
  const ref = useRef<HTMLElement>(null);
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });
  useEffect(() => {
    const onDownload = (e: Event) => {
      const id = (e as CustomEvent<{ runId?: string }>).detail?.runId;
      if (id && id !== runId) return;
      if (stateRef.current) return; // already shown once, or dismissed
      setPostNextState(runId, "open");
      stateRef.current = "open";
      setLocal("open");
      // A phone may be scrolled far down the grid: bring the card into view, once.
      window.setTimeout(() => ref.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 150);
    };
    window.addEventListener(AD_DOWNLOADED_EVENT, onDownload);
    return () => window.removeEventListener(AD_DOWNLOADED_EVENT, onDownload);
  }, [runId]);
  if (state !== "open") return null;
  const close = () => {
    setPostNextState(runId, "closed");
    setLocal("closed");
  };
  return (
    <section ref={ref} data-testid="post-next-card" aria-labelledby="post-next-title" className="relative space-y-3 rounded-2xl border border-primary/30 bg-primary/5 p-4 sm:p-5">
      <button type="button" onClick={close} className="absolute right-1 top-1 inline-flex size-11 items-center justify-center rounded-full text-muted-foreground hover:text-foreground" aria-label="Close this">
        <X className="size-4" aria-hidden />
      </button>
      <div className="space-y-1 pr-10">
        <h3 id="post-next-title" className="text-lg font-semibold tracking-tight">Saved. Next: post them.</h3>
        <p className="text-sm text-muted-foreground">Your ads do nothing until they are on Facebook or Instagram. Here is the short version:</p>
      </div>
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        {postNextSteps().map((t) => <li key={t}>{t}</li>)}
      </ol>
      <Button type="button" size="lg" className="h-12 w-full text-base" onClick={() => openLaunchGuide(runId, "post_download_card")}>Show me how</Button>
    </section>
  );
}
