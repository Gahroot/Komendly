"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAdCountdown } from "@/hooks/useAdCountdown";
import type { AdGoalValue, Corrections, Extraction } from "@/lib/ads/contracts";
import { AdsApiError, postJson } from "@/lib/ads/run-client";
import { track } from "@/lib/analytics/track";
import { ozzy } from "@/components/ozzy/store";
import type { RunView } from "@/lib/ads/run-types";
import { ConfirmChanges } from "./confirm-changes";
import { ConfirmCountdown } from "./confirm-countdown";
import { ConfirmSummary } from "./confirm-summary";
import { RetryExtractionDialog } from "./retry-extraction-dialog";

const HOLD_EVERY_MS = 10_000;

interface Draft {
  audience: string;
  mainOffer: string;
  pains: string[];
  landingPage: string;
  goal: AdGoalValue;
}

function initialDraft(e: Extraction, goal: AdGoalValue): Draft {
  return { audience: e.audience, mainOffer: e.mainOffer, pains: e.pains.map((p) => p.text), landingPage: e.landingPage, goal: goal === "auto" ? e.suggestedGoal : goal };
}

/** Only the fields the user actually changed. */
function diff(draft: Draft, base: Draft): Corrections {
  const c: Corrections = {};
  if (draft.audience.trim() !== base.audience) c.audience = draft.audience.trim();
  if (draft.mainOffer.trim() !== base.mainOffer) c.mainOffer = draft.mainOffer.trim();
  const pains = draft.pains.map((p) => p.trim()).filter(Boolean);
  if (JSON.stringify(pains) !== JSON.stringify(base.pains)) c.pains = pains;
  if (draft.landingPage.trim() !== base.landingPage) c.landingPage = draft.landingPage.trim();
  if (draft.goal !== base.goal) c.goal = draft.goal;
  return c;
}

export function ExtractionReview({ run, extraction, onChanged }: { run: RunView; extraction: Extraction; onChanged: () => void }) {
  const base = useMemo(() => initialDraft(extraction, run.goal), [extraction, run.goal]);
  const [draft, setDraft] = useState<Draft>(base);
  const [focused, setFocused] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [changing, setChanging] = useState(false);
  // "Pause", or opening "Change something": the owner has taken control, so only the button starts the ads.
  const [paused, setPaused] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const confirming = useRef(false);
  const editing = focused || dialogOpen || changing || paused;
  const seconds = useAdCountdown(run.confirmDeadline, run.serverNow, editing);

  useEffect(() => {
    void postJson(`/api/ads/runs/${run.id}/events`, { name: "extraction_shown" }).catch(() => undefined);
  }, [run.id]);

  useEffect(() => {
    if (editing) ozzy.emit({ type: "review:editing" });
  }, [editing]);

  // Server is the source of truth: keep extending the deadline while the user edits.
  useEffect(() => {
    if (!editing) return;
    const hold = () => void postJson(`/api/ads/runs/${run.id}/hold`, {}).then(onChanged).catch(() => undefined);
    hold();
    const t = window.setInterval(hold, HOLD_EVERY_MS);
    return () => window.clearInterval(t);
  }, [editing, run.id, onChanged]);

  const confirm = useCallback(
    async (auto: boolean) => {
      if (confirming.current) return;
      confirming.current = true;
      setSubmitting(true);
      try {
        const corrections = diff(draft, base);
        await postJson(`/api/ads/runs/${run.id}/confirm`, { corrections, auto });
        track("run_confirmed", { run_id: run.id, auto, edited: Object.keys(corrections).length > 0 });
        ozzy.emit({ type: "review:confirmed" });
        onChanged();
      } catch (err) {
        if (err instanceof AdsApiError && err.code === "already_confirmed") {
          toast.warning("Your ads had already started, so these edits weren't applied.", { description: "You can change the brand profile and generate more ads afterwards." });
          onChanged();
          return;
        }
        confirming.current = false;
        setSubmitting(false);
        toast.error(err instanceof AdsApiError ? err.message : "Ozzy couldn't start your ads. Please try again.");
      }
    },
    [draft, base, run.id, onChanged],
  );

  useEffect(() => {
    if (seconds !== 0 || editing) return;
    const t = window.setTimeout(() => void confirm(true), 0);
    return () => window.clearTimeout(t);
  }, [seconds, editing, confirm]);

  // If the run moves on without us (auto-confirm elsewhere, deadline passed) say so instead of dropping edits silently.
  const dirtyRef = useRef(false);
  useEffect(() => {
    dirtyRef.current = Object.keys(diff(draft, base)).length > 0;
  }, [draft, base]);
  useEffect(
    () => () => {
      if (dirtyRef.current && !confirming.current) toast.warning("Your ads had already started, so your edits weren't applied.");
    },
    [],
  );

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  const toggleChanging = () => {
    setChanging((c) => !c);
    setPaused(true);
  };

  return (
    <div
      className="mx-auto w-full max-w-2xl space-y-6 pb-36 md:pb-0"
      onFocusCapture={() => setFocused(true)}
      onBlurCapture={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <header className="space-y-2 text-center">
        <h2 className="font-[family-name:var(--font-fraunces)] text-3xl font-medium tracking-tight sm:text-4xl">Here&apos;s what Ozzy found</h2>
        <p className="text-base text-muted-foreground">Does this look right? If it does, Ozzy makes your ads.</p>
      </header>
      <ConfirmSummary
        extraction={extraction}
        logoUrl={run.logoUrl}
        draft={draft}
        footer={
          <>
            <button type="button" aria-expanded={changing} onClick={toggleChanging} className="rounded-sm text-sm font-medium underline underline-offset-4 hover:text-primary">
              Change something
            </button>
            <RetryExtractionDialog runId={run.id} retriesLeft={run.retriesLeft} onDone={onChanged} onOpenChange={setDialogOpen} />
          </>
        }
      />
      {changing && <ConfirmChanges draft={draft} sources={extraction.pains} onChange={set} onDone={() => setChanging(false)} />}
      <div
        data-testid="confirm-bar"
        className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-lg backdrop-blur md:static md:z-auto md:border-0 md:bg-transparent md:p-0 md:shadow-none md:backdrop-blur-none"
      >
        <div className="mx-auto flex max-w-2xl flex-col gap-2 md:items-center">
          <Button size="lg" data-testid="confirm-primary" className="h-12 w-full text-base md:w-auto md:min-w-72" onClick={() => void confirm(false)} disabled={submitting}>
            {submitting ? <Loader2 className="animate-spin" /> : null} Looks right, make my ads <ArrowRight />
          </Button>
          <ConfirmCountdown seconds={seconds} paused={editing} onPause={() => setPaused(true)} />
        </div>
      </div>
    </div>
  );
}
