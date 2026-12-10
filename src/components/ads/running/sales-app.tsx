"use client";

import { useCallback, useRef, useState } from "react";
import { Loader2, Megaphone, Store } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { InlineError } from "@/components/ui/inline-error";
import { cn } from "@/lib/utils";
import { SALES_RANGES, SALES_RANGE_LABEL, STORE_NOT_CONNECTED, asOfLabel, salesTiles, type SalesRange } from "@/lib/ads/running/sales";
import type { SalesView } from "@/lib/ads/running/sales-server";
import { api } from "./api";
import { useReconnected, useRunningShell } from "./running-shell";
import { useTimeZone } from "./use-time-zone";

type Ok = Extract<SalesView, { access: "ok" }>;

/** Four numbers about what the ads brought, a row of date pills, "as of" time, and an honest "Not connected" for the store's own orders. */
export function SalesApp({ initial }: { initial: Ok }) {
  const [view, setView] = useState<Ok>(initial);
  const [range, setRange] = useState<SalesRange>(initial.range);
  const [loading, setLoading] = useState(false);
  const tz = useTimeZone();
  const { setReconnect } = useRunningShell();
  const seq = useRef(0);

  const load = useCallback(async (r: SalesRange) => {
    const my = ++seq.current;
    setLoading(true);
    const res = await api<SalesView>(`/api/ads/running/sales?range=${r}`);
    if (my !== seq.current) return; // a newer pill was tapped
    setLoading(false);
    if (res.ok && res.data.access === "ok") { setView(res.data); setReconnect(res.data.reconnect); }
    else setView((v) => ({ ...v, range: r, numbers: null, readError: res.ok ? "We couldn't read your numbers." : res.error }));
  }, [setReconnect]);
  useReconnected(() => void load(range));

  const pick = (r: SalesRange) => { if (r === range) return; setRange(r); void load(r); };
  const tiles = view.numbers ? salesTiles(view.numbers, view.currency) : [];

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
      <header className="space-y-2">
        <h1 className="font-display text-balance text-3xl font-medium tracking-[-0.02em] sm:text-4xl">Sales</h1>
        <p className="text-pretty text-lg text-muted-foreground">What Facebook counted from your ads.</p>
      </header>

      {!view.hasAds ? (
        <EmptyState icon={Megaphone} title="Your ads aren't on yet." description="Once your ads are running, what they bring shows up here." action={{ label: "Choose ads to run", href: "/ads/app" }} />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div role="radiogroup" aria-label="Date range" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
              {SALES_RANGES.map((r) => (
                <button key={r} type="button" role="radio" aria-checked={range === r} onClick={() => pick(r)}
                  className={cn("inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50", range === r ? "border-transparent bg-foreground text-background" : "border-border text-muted-foreground hover:bg-accent hover:text-foreground")}>
                  {SALES_RANGE_LABEL[r]}
                </button>
              ))}
            </div>
            <p suppressHydrationWarning className="flex items-center gap-1.5 text-sm text-muted-foreground" aria-live="polite">
              {loading ? <><Loader2 aria-hidden className="size-3.5 animate-spin" /> Reading Facebook…</> : view.numbers ? asOfLabel(view.asOf, tz) : null}
            </p>
          </div>

          {view.readError ? (
            <InlineError message={`${view.readError} Your ads are not affected.`} onRetry={() => void load(range)} />
          ) : (
            <dl className={cn("grid grid-cols-2 gap-3 transition-opacity", loading && "opacity-50")}>
              {tiles.map((t) => (
                <div key={t.label} className="rounded-2xl border border-border bg-card/50 p-4">
                  <dd className="font-display text-3xl tabular-nums">{t.value}</dd>
                  <dt className="mt-1 text-sm text-muted-foreground">{t.label}</dt>
                  {t.hint && <p className="mt-1 text-xs text-muted-foreground">{t.hint}</p>}
                </div>
              ))}
            </dl>
          )}
        </>
      )}

      <section aria-labelledby="store-h" className="space-y-2 rounded-2xl border border-dashed border-border p-4 sm:p-5">
        <div className="flex items-center justify-between gap-3">
          <h2 id="store-h" className="flex items-center gap-2 font-display text-lg font-medium"><Store aria-hidden className="size-5 text-muted-foreground" /> {STORE_NOT_CONNECTED.title}</h2>
          <span className="rounded-full border border-border px-2.5 py-1 text-xs font-medium text-muted-foreground">{STORE_NOT_CONNECTED.badge}</span>
        </div>
        <p className="text-sm text-muted-foreground">{STORE_NOT_CONNECTED.body}</p>
      </section>
    </div>
  );
}
