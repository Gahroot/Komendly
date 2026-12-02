"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import useSWR from "swr";
import { CheckCircle2, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { summarizeRefresh, type BrandRefreshResult, type BrandRefreshView } from "@/lib/ads/brand-refresh-contract";
import { adsFetcher, AdsApiError, postJson } from "@/lib/ads/run-client";

/** Followed every 2.5 s while the site is being read (same beat as the style previews), then we stop asking. */
export const REFRESH_POLL_MS = 2500;
export const REFRESH_GIVE_UP_MS = 3 * 60 * 1000;

export const REFRESH_PROMISE = "Your own corrections are never overwritten. This doesn't make ads or use credits.";
export const REFRESH_CHECK_FAILED = "We couldn't check on it. Check your connection, then try again.";
export const REFRESH_SLOW = "This is taking longer than usual. You can leave this page and come back in a few minutes.";

export type RefreshPhase = "idle" | "reading" | "done" | "failed" | "slow";
export interface RefreshUi {
  phase: RefreshPhase;
  result?: Extract<BrandRefreshResult, { ok: true }>;
  /** Plain reason when failed. */
  message?: string;
  /** False when trying again right now cannot work (the daily limit). */
  retryable?: boolean;
}

export function formatReadDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** What the button area looks like in each state. No data fetching here, so every state can be shown and tested on its own. */
export function RefreshBrandStatus({ domain, lastReadAt, ui, compact = false, onRefresh }: { domain: string; lastReadAt: string | null; ui: RefreshUi; compact?: boolean; onRefresh: () => void }) {
  const date = formatReadDate(lastReadAt);
  const small = compact ? "text-xs" : "text-sm";
  const note = compact ? null : <p className="text-xs text-muted-foreground">{REFRESH_PROMISE}</p>;

  if (ui.phase === "reading") {
    return (
      <div className="space-y-2" role="status" aria-live="polite" data-refresh="reading">
        <Button type="button" variant={compact ? "ghost" : "outline"} size="sm" disabled className={compact ? "h-7 px-2 text-xs" : undefined}>
          <Loader2 className="animate-spin" aria-hidden /> Ozzy is reading {domain}…
        </Button>
        {note}
      </div>
    );
  }

  if (ui.phase === "done" && ui.result) {
    const s = summarizeRefresh(ui.result);
    const readDate = formatReadDate(ui.result.readAt);
    return (
      <div className="space-y-1" role="status" aria-live="polite" data-refresh="done">
        <p className={`flex items-start gap-1.5 font-medium ${small}`}>
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /> <span>{s.headline}</span>
        </p>
        {s.kept && <p className={`text-muted-foreground ${small}`}>{s.kept}</p>}
        {readDate && <p className="text-xs text-muted-foreground">Last updated {readDate}</p>}
        {note}
      </div>
    );
  }

  if (ui.phase === "failed" || ui.phase === "slow") {
    const text = ui.phase === "slow" ? REFRESH_SLOW : (ui.message ?? REFRESH_CHECK_FAILED);
    const again = ui.phase === "slow" ? "Check again" : "Try again";
    return (
      <div className="space-y-2" data-refresh={ui.phase}>
        <p role={ui.phase === "failed" ? "alert" : "status"} className={`${small} ${ui.phase === "failed" ? "text-destructive" : "text-muted-foreground"}`}>{text}</p>
        {ui.retryable !== false && (
          <Button type="button" variant="outline" size="sm" onClick={onRefresh} className={compact ? "h-7 px-2 text-xs" : undefined}>
            <RefreshCw aria-hidden /> {again}
          </Button>
        )}
      </div>
    );
  }

  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground" data-refresh="idle">
        {date && <span>Last updated {date}</span>}
        <Button type="button" variant="ghost" size="sm" onClick={onRefresh} className="h-7 px-2 text-xs" aria-label={`Update ${domain} from my website`}>
          <RefreshCw className="size-3.5" aria-hidden /> Update from my website
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-2" data-refresh="idle">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button type="button" variant="outline" size="sm" onClick={onRefresh}>
          <RefreshCw aria-hidden /> Update from my website
        </Button>
        {date && <span className="text-xs text-muted-foreground">Last updated {date}</span>}
      </div>
      {note}
    </div>
  );
}

const refreshUrl = (brandId: string) => `/api/ads/brands/${brandId}/refresh`;

/** Asks for a refresh and follows it until it is done, failed, or has taken too long. `checkOnMount`: pick up one that is already running. */
export function useBrandRefresh({ brandId, checkOnMount = false, onUpdated }: { brandId: string; checkOnMount?: boolean; onUpdated?: () => void }) {
  const [ui, setUi] = useState<RefreshUi>({ phase: "idle" });
  const [attempt, setAttempt] = useState(0);
  const [polling, setPolling] = useState(false);
  const updated = useRef(onUpdated);
  useEffect(() => { updated.current = onUpdated; });

  const finish = useCallback((view: BrandRefreshView) => {
    setPolling(false);
    const r = view.result;
    if (view.state === "done" && r?.ok) {
      setUi({ phase: "done", result: r });
      updated.current?.();
    } else {
      setUi({ phase: "failed", message: r && !r.ok ? r.message : REFRESH_CHECK_FAILED });
    }
  }, []);

  const follow = useCallback(() => {
    setUi({ phase: "reading" });
    setAttempt((a) => a + 1);
    setPolling(true);
  }, []);

  useEffect(() => {
    if (!checkOnMount) return;
    let live = true;
    adsFetcher<BrandRefreshView>(refreshUrl(brandId)).then((v) => { if (live && v.state === "pending") follow(); }).catch(() => undefined);
    return () => { live = false; };
  }, [brandId, checkOnMount, follow]);

  // One key per ask, so an old answer is never mistaken for the new one. The interval is fixed while we follow (the key goes null
  // the moment we stop): a function of the latest answer would never start, because this hook does not read `data`, so SWR would not
  // re-render when the first answer arrives and its polling effect would keep the "no answer yet" interval of 0.
  useSWR<BrandRefreshView>(polling ? ["brand-refresh", brandId, attempt] : null, () => adsFetcher<BrandRefreshView>(refreshUrl(brandId)), {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
    refreshInterval: REFRESH_POLL_MS,
    onSuccess: (view) => {
      if (view.state !== "pending") finish(view);
    },
    onError: () => {
      setPolling(false);
      setUi({ phase: "failed", message: REFRESH_CHECK_FAILED });
    },
  });
  useEffect(() => {
    if (!polling) return;
    const t = setTimeout(() => {
      setPolling(false);
      setUi({ phase: "slow" });
    }, REFRESH_GIVE_UP_MS);
    return () => clearTimeout(t);
  }, [polling, attempt]);

  const start = useCallback(async () => {
    setUi({ phase: "reading" });
    try {
      const view = await postJson<BrandRefreshView>(refreshUrl(brandId), {});
      if (view.state === "done" || view.state === "failed") finish(view);
      else follow();
    } catch (e) {
      setUi({ phase: "failed", message: e instanceof AdsApiError ? e.message : "Something went wrong. Please try again.", retryable: !(e instanceof AdsApiError && e.status === 429) });
    }
  }, [brandId, finish, follow]);

  return { ui, start };
}

/** "Update from my website": re-reads the saved site and refreshes the saved brand info (your own corrections stay). */
export function RefreshBrandButton({ brandId, domain, lastReadAt, compact = false, checkOnMount = false, onUpdated }: {
  brandId: string;
  domain: string;
  lastReadAt: string | null;
  compact?: boolean;
  checkOnMount?: boolean;
  onUpdated?: () => void;
}) {
  const { ui, start } = useBrandRefresh({ brandId, checkOnMount, onUpdated });
  return <RefreshBrandStatus domain={domain} lastReadAt={lastReadAt} ui={ui} compact={compact} onRefresh={() => void start()} />;
}
