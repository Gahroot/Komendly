"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ConvertJobStatusView } from "@/lib/ads/convert-contract";
import { CARD_COPY, buttonDisabled, pollDelay, pollStep, runningJobId, startError, type CardPhase } from "@/lib/ads/make-editable-logic";

/**
 * "Make this ad editable" for an AI-drawn flat ad. One plain card, one big button. The card asks the server whether the feature
 * is on for this ad and draws nothing when it is not (so it is safe to place anywhere). `onDone` runs once the ad is editable:
 * the parent reloads the ad. Closing the page is fine: the next tap finds the running job and follows it.
 */
export function MakeEditableCard({ adId, runId, disabled, onDone }: { adId: string; runId: string; disabled?: boolean; onDone: () => void }) {
  const [phase, setPhase] = useState<CardPhase>("checking");
  const [text, setText] = useState<string>(CARD_COPY.working);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onDoneRef = useRef(onDone);

  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  // Is it on for this ad? (Off, or not a flat ad: draw nothing.)
  useEffect(() => {
    let live = true;
    fetch(`/api/ads/ads/${encodeURIComponent(adId)}/make-editable`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { available?: unknown } | null) => { if (live) setPhase(d?.available === true ? "idle" : "hidden"); })
      .catch(() => { if (live) setPhase("hidden"); });
    return () => { live = false; };
  }, [adId]);

  const follow = useCallback((jobId: string) => {
    const started = Date.now();
    setPhase("working");
    setText(CARD_COPY.working);
    const tick = async () => {
      if (!alive.current) return;
      const elapsed = Date.now() - started;
      let view: ConvertJobStatusView | null = null;
      try {
        const r = await fetch(`/api/ads/ads/${encodeURIComponent(adId)}/convert-jobs/${encodeURIComponent(jobId)}`, { cache: "no-store" });
        view = r.ok ? ((await r.json()) as ConvertJobStatusView) : null;
      } catch {
        view = null; // a hiccup in the network is not a failure of the job
      }
      if (!alive.current) return;
      const step = pollStep(view, elapsed);
      if (step.next === "done") {
        setPhase("done");
        onDoneRef.current();
        return;
      }
      if (step.next === "failed") {
        setError(step.message);
        setPhase("failed");
        return;
      }
      setText(step.text);
      const delay = pollDelay(elapsed);
      if (delay !== null) timer.current = setTimeout(tick, delay);
    };
    timer.current = setTimeout(tick, 2000);
  }, [adId]);

  const start = useCallback(async () => {
    setError(null);
    setPhase("starting");
    try {
      const res = await fetch(`/api/ads/ads/${encodeURIComponent(adId)}/make-editable`, { method: "POST" });
      const body = (await res.json().catch(() => null)) as { jobId?: unknown; code?: unknown; error?: unknown } | null;
      if (!alive.current) return;
      if (res.ok && typeof body?.jobId === "string") return follow(body.jobId);
      const running = runningJobId(res.status, body);
      if (running) return follow(running);
      const e = startError(res.status, body);
      if (e.hide) return setPhase("hidden");
      setError(e.message);
      setPhase("failed");
    } catch {
      if (!alive.current) return;
      setError(CARD_COPY.generic);
      setPhase("failed");
    }
  }, [adId, follow]);

  if (phase === "checking" || phase === "hidden") return null;
  const busy = phase === "starting" || phase === "working";
  return (
    <section className="space-y-3 rounded-2xl border border-primary/30 bg-primary/5 p-4 sm:p-5" aria-label={CARD_COPY.title} data-run={runId}>
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><Sparkles className="size-4 text-primary" aria-hidden /> {CARD_COPY.title}</h3>
        <p className="text-sm text-muted-foreground">{CARD_COPY.blurb}</p>
      </div>
      {busy && (
        <p className="flex items-center gap-2 text-sm font-medium" role="status" aria-live="polite">
          <Loader2 className="size-4 animate-spin" aria-hidden /> {phase === "starting" ? CARD_COPY.working : text}
        </p>
      )}
      {phase === "done" && (
        <p className="flex items-center gap-2 text-sm font-medium" role="status"><CheckCircle2 className="size-4 text-primary" aria-hidden /> {CARD_COPY.done}</p>
      )}
      {phase === "failed" && error && <p className="text-sm font-medium text-destructive" role="alert">{error}</p>}
      {phase !== "done" && (
        <Button type="button" size="lg" className="w-full sm:w-auto" onClick={start} disabled={buttonDisabled(phase, disabled)}>
          {phase === "failed" ? CARD_COPY.retry : CARD_COPY.button}
        </Button>
      )}
    </section>
  );
}
