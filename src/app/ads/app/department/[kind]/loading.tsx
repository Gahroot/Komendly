import { AdsNav } from "@/components/ads/ads-nav";
import { Skeleton } from "@/components/ui/skeleton";

/** Shown while the page loads: the shape of the page, no spinner. */
export default function Loading() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-8 sm:px-6 sm:py-10" aria-busy="true">
        <div className="flex items-start gap-4">
          <Skeleton className="size-14 shrink-0 rounded-xl" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-3 w-32" />
            <Skeleton className="h-9 w-3/4" />
            <Skeleton className="h-4 w-full" />
          </div>
        </div>
        <Skeleton className="h-32 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
      </main>
    </div>
  );
}
