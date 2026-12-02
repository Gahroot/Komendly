"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AdsApiError, postJson } from "@/lib/ads/run-client";
import { makeMoreLabel, packLevels, shortPackLine } from "@/lib/ads/pack-shortfall";
import type { RunView } from "@/lib/ads/run-types";

/**
 * A finished pack with fewer ads than promised: "3 ads didn't come out. [Make 3 more]". Uses the pack's own settings (what the ads say,
 * sizes, saved brand), shows no credit maths unless credits are the problem, and gives a free pack a next step instead of a dead line.
 */
export function ShortPackCard({ run, shortBy }: { run: RunView; shortBy: number }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; credits: boolean } | null>(null);

  async function more() {
    setBusy(true);
    setProblem(null);
    try {
      const { runId } = await postJson<{ runId: string }>("/api/ads/runs", {
        url: run.url,
        count: shortBy,
        awareness: packLevels(run.ads.filter((a) => !a.bonusKind), ["problem_aware", "solution_aware"] as const),
        ratios: run.ratios.length ? run.ratios : ["4:5"],
        brandProfileId: run.brandProfileId ?? undefined,
      });
      window.location.assign(`/ads/runs/${runId}`); // a plain page load: this card also renders inside the gallery, outside any router
    } catch (err) {
      setBusy(false);
      const credits = err instanceof AdsApiError && err.code === "insufficient_credits";
      setProblem({ message: err instanceof AdsApiError ? err.message : "Something went wrong. Please try again.", credits });
    }
  }

  return (
    <div className="space-y-3 rounded-xl border bg-card/60 p-4" data-testid="short-pack">
      <p className="text-sm font-medium">{shortPackLine(shortBy)}</p>
      {run.isTrial ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">Your free pack is done. Pick a plan to make the rest.</p>
          <Button asChild variant="outline" className="h-11"><Link href="/ads/billing">See plans</Link></Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" className="h-11" disabled={busy} onClick={() => void more()}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : null} {makeMoreLabel(shortBy)}
          </Button>
          {problem && <p role="alert" className="text-sm text-destructive">{problem.message}</p>}
          {problem?.credits && <Button asChild variant="outline" className="h-11"><Link href="/ads/billing">Get more credits</Link></Button>}
        </div>
      )}
    </div>
  );
}
