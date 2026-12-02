"use client";

import Link from "next/link";
import { ChevronRight, Palette } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAdBrands } from "@/hooks/useAdBrands";
import { savePendingRun } from "@/lib/ads/run-client";
import type { BrandSummary } from "@/lib/ads/run-types";
import { startHref } from "@/lib/ads/url-submit";
import { BrandAvatar } from "./brand-avatar";
import { BrandSwatches } from "./brand-swatches";
import { RefreshBrandButton, REFRESH_PROMISE } from "./refresh-brand-button";

export const BRANDS_EMPTY = "No brands yet. Paste your website and Ozzy sets one up for you.";
export const BRANDS_ERROR = "We couldn't load your brands. Reload the page to try again.";

/** Same boxes as a real row (top line, then the buttons line), so nothing jumps when the brands arrive. */
export function BrandListSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <ul className="space-y-3" aria-busy="true" aria-label="Loading your brands">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="glass-subtle rounded-2xl">
          <div className="flex min-h-16 items-center gap-3 p-3">
            <Skeleton className="size-10 shrink-0 rounded-xl" />
            <div className="flex-1 space-y-2"><Skeleton className="h-4 w-32" /><Skeleton className="h-3 w-24" /></div>
          </div>
          <div className="flex flex-col gap-2 border-t border-border/50 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
            <Skeleton className="h-7 w-44" />
            <Skeleton className="h-11 w-full rounded-lg sm:h-9 sm:w-24" />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function BrandListEmpty() {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed p-8 text-center">
      <div className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary"><Palette className="size-5" aria-hidden /></div>
      <p className="max-w-xs font-medium">{BRANDS_EMPTY}</p>
      <Button asChild className="h-11"><Link href="/ads/app">Paste your website</Link></Button>
    </div>
  );
}

/** The rows themselves: logo, name, domain, colours, when it was last read, and the two things to do (update it, make ads). */
export function BrandListRows({ brands, limit, onUpdated }: { brands: BrandSummary[]; limit?: number; onUpdated?: () => void }) {
  const shown = limit ? brands.slice(0, limit) : brands;
  return (
    <div className="space-y-3">
      {!limit && <p className="text-sm text-muted-foreground">Changed something on your website? Use Update from my website. {REFRESH_PROMISE}</p>}
      <ul className="space-y-3">
        {shown.map((b) => (
          <li key={b.id} className="glass-subtle rounded-2xl">
            <Link href={`/ads/brands/${b.id}`} className="flex min-h-16 items-center gap-3 rounded-t-2xl p-3 transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring">
              <BrandAvatar name={b.name ?? b.domain} logoUrl={b.logoUrl} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{b.name ?? b.domain}</p>
                <p className="truncate text-xs text-muted-foreground">{b.domain}</p>
              </div>
              <div className="sm:hidden"><BrandSwatches colors={b.colors} max={4} /></div>
              <div className="hidden sm:block"><BrandSwatches colors={b.colors} max={limit ? 3 : 6} /></div>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
            {!limit && (
              <div className="flex flex-col gap-2 border-t border-border/50 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <RefreshBrandButton brandId={b.id} domain={b.domain} lastReadAt={b.lastReadAt} compact onUpdated={onUpdated} />
                <Button asChild className="h-11 w-full sm:h-9 sm:w-auto">
                  {/* Saved first, as the home form does: the start page reads a saved request before the address in the link. */}
                  <Link href={startHref(b.url, "auto", true)} onClick={() => savePendingRun({ url: b.url, goal: "auto" })} aria-label={`Make ads for ${b.domain}`}>Make ads</Link>
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Brand profiles in the workspace; `limit` for the compact home-page version. */
export function AdsBrandList({ limit }: { limit?: number }) {
  const { data, error, mutate } = useAdBrands();
  if (error) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed p-8 text-center" role="alert">
        <p className="max-w-xs text-sm text-destructive">{BRANDS_ERROR}</p>
        <Button type="button" variant="outline" className="h-11" onClick={() => void mutate()}>Try again</Button>
      </div>
    );
  }
  if (!data) return <BrandListSkeleton />;
  if (data.brands.length === 0) return <BrandListEmpty />;
  return <BrandListRows brands={data.brands} limit={limit} onUpdated={() => void mutate()} />;
}
