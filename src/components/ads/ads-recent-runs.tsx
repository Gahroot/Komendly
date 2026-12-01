"use client";

import { useState } from "react";
import Link from "next/link";
import { CircleAlert, Clock, ImageOff, Loader2, XCircle } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useAdRuns } from "@/hooks/useAdRuns";
import { adCountLabel, HOME_PACKS_FIRST, isRunSettled, packName, packStatusLabel, shortDate } from "@/lib/ads/home-model";
import type { RunStatus, RunSummary } from "@/lib/ads/run-types";
import { OzzyDrawing, PreviewImage } from "./ad-media";

/** Same box in every state (loading, loaded, no pictures yet): two small ads side by side on a phone, three from `sm` up (4:5 each). */
const STRIP = "aspect-[8/5] sm:aspect-[12/5]";

function Thumbs({ run }: { run: RunSummary }) {
  const thumbs = run.thumbs ?? [];
  if (thumbs.length === 0) {
    const busy = !isRunSettled(run.status);
    return (
      <span className={`relative block ${STRIP} overflow-hidden rounded-lg bg-muted`}>
        {busy ? <OzzyDrawing compact label={packStatusLabel(run.status) ?? "Ozzy is working"} /> : <span className="absolute inset-0 flex items-center justify-center text-muted-foreground"><ImageOff className="size-5" aria-hidden /></span>}
      </span>
    );
  }
  return (
    <span className="grid grid-cols-2 gap-1 sm:grid-cols-3">
      {[0, 1, 2].map((i) => thumbs[i]
        ? <PreviewImage key={i} src={thumbs[i]} compact alt="" className={`aspect-[4/5] w-full rounded-md ${i === 2 ? "max-sm:hidden" : ""}`} />
        : <span key={i} aria-hidden className={`block aspect-[4/5] w-full rounded-md bg-muted/50 ${i === 2 ? "max-sm:hidden" : ""}`} />)}
    </span>
  );
}

/** Status in plain words, shown only when the pack is not simply ready (icon + words, never colour alone). */
function StatusPill({ status }: { status: RunStatus }) {
  const label = packStatusLabel(status);
  if (!label) return null;
  const busy = !isRunSettled(status) && status !== "awaiting_confirm";
  const Icon = busy ? Loader2 : status === "awaiting_confirm" ? Clock : status === "partial" ? CircleAlert : XCircle;
  const tone = busy ? "text-primary" : status === "awaiting_confirm" || status === "partial" ? "text-[var(--warning)]" : "text-destructive";
  return (
    <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium text-foreground">
      <Icon className={`size-3 ${tone} ${busy ? "animate-spin" : ""}`} aria-hidden />
      {label}
    </span>
  );
}

function PackTile({ run }: { run: RunSummary }) {
  const status = packStatusLabel(run.status);
  return (
    <Link
      href={`/ads/runs/${run.id}`}
      aria-label={`${packName(run)}, ${adCountLabel(run)}${status ? `, ${status}` : ""}`}
      className="group block rounded-2xl border bg-card p-2.5 shadow-[var(--glass-rim)] transition-colors hover:border-[var(--studio-gold,#f5c542)]/50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring"
    >
      <Thumbs run={run} />
      <span className="mt-2.5 block truncate px-0.5 text-sm font-medium">{packName(run)}</span>
      <span className="mt-0.5 flex min-h-6 flex-wrap items-center gap-x-1.5 gap-y-1 px-0.5 text-xs text-muted-foreground tabular-nums">
        <span>{adCountLabel(run)} · {shortDate(run.createdAt)}</span>
        <StatusPill status={run.status} />
      </span>
    </Link>
  );
}

function TileSkeleton() {
  return (
    <div className="rounded-2xl border bg-card p-2.5" aria-hidden>
      <Skeleton className={`${STRIP} w-full rounded-lg`} />
      <Skeleton className="mt-2.5 h-4 w-3/4" />
      <Skeleton className="mt-2 h-4 w-1/2" />
    </div>
  );
}

/** "My latest ads": the newest packs as picture tiles, each opening its pack. `expected` = how many to hold space for while loading. */
export function AdsRecentRuns({ expected = 2 }: { expected?: number }) {
  const { data, error, mutate } = useAdRuns();
  const [all, setAll] = useState(false);
  const runs = data?.runs ?? [];
  const shown = all ? runs : runs.slice(0, HOME_PACKS_FIRST);
  return (
    <section aria-labelledby="my-latest-ads" className="space-y-3">
      <h2 id="my-latest-ads" className="font-display text-xl font-medium">My latest ads</h2>
      {error ? (
        <div className="flex min-h-[120px] flex-col items-start justify-center gap-2 rounded-2xl border border-dashed p-4 text-sm" role="status">
          <p className="text-muted-foreground">Couldn&apos;t load your ads.</p>
          <button type="button" onClick={() => void mutate()} className="inline-flex min-h-11 items-center font-medium underline underline-offset-4">Try again</button>
        </div>
      ) : !data ? (
        // The page knows how many packs there are, so the skeleton holds exactly the space the tiles will take.
        expected <= 0 ? <Skeleton className="h-[58px] rounded-2xl" aria-busy="true" aria-label="Loading your latest ads" /> : (
          <div className="grid grid-cols-2 gap-3" aria-busy="true" aria-label="Loading your latest ads">
            {Array.from({ length: Math.min(expected, HOME_PACKS_FIRST) }, (_, i) => <TileSkeleton key={i} />)}
          </div>
        )
      ) : runs.length === 0 ? (
        <p className="rounded-2xl border border-dashed p-4 text-sm text-muted-foreground">No ads here yet. Paste your website above and Ozzy makes your first ones.</p>
      ) : (
        <>
          <ul className="grid grid-cols-2 gap-3">
            {shown.map((run) => <li key={run.id}><PackTile run={run} /></li>)}
          </ul>
          {runs.length > HOME_PACKS_FIRST && (
            <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all} className="inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4">
              {all ? "Show fewer" : `Show all ${runs.length}`}
            </button>
          )}
        </>
      )}
    </section>
  );
}
