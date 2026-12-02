// What a page looks like while it loads: the header (title bar + one line), then grey tiles in the same grid the real
// page uses, so nothing jumps when the content arrives. Pulses via the shared Skeleton. `navBar` also holds the 56px
// top bar of the /ads pages (their pages draw their own bar, so a loading screen above them must reserve it).
// Use it from loading.tsx files: `<PageSkeleton />` (grid of tiles) or `<PageSkeleton layout="list" />` (rows).
import { cn } from "@/lib/utils";
import { Skeleton } from "./skeleton";

export interface PageSkeletonProps {
  /** grid = picture tiles (library, packs); list = rows (settings, lists). */
  layout?: "grid" | "list";
  /** How many tiles or rows to hold space for. */
  count?: number;
  /** Reserve the /ads top bar and its centred column. */
  navBar?: boolean;
  className?: string;
}

export function PageSkeleton({ layout = "grid", count = 4, navBar = false, className }: PageSkeletonProps) {
  const body = (
    <div className={cn("space-y-8", className)}>
      <div className="space-y-3" aria-hidden>
        <Skeleton className="h-9 w-48 max-w-[70%] rounded-lg sm:h-10" />
        <Skeleton className="h-4 w-72 max-w-full" />
      </div>
      {layout === "grid" ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-hidden>
          {Array.from({ length: count }, (_, i) => (
            <div key={i} className="space-y-2">
              <Skeleton className="aspect-[4/5] w-full rounded-2xl" />
              <Skeleton className="h-4 w-3/4" />
            </div>
          ))}
        </div>
      ) : (
        <div className="space-y-3" aria-hidden>
          {Array.from({ length: count }, (_, i) => <Skeleton key={i} className="h-16 w-full rounded-2xl" />)}
        </div>
      )}
    </div>
  );
  return (
    <div role="status" aria-busy="true" aria-live="polite" data-testid="page-skeleton">
      <span className="sr-only">Loading…</span>
      {navBar ? (
        <>
          <div aria-hidden className="h-14 border-b bg-background/70" />
          <div className="mx-auto max-w-3xl px-4 pb-16 pt-8 sm:px-6 sm:pt-10">{body}</div>
        </>
      ) : body}
    </div>
  );
}
