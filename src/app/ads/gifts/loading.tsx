import { AdsNav } from "@/components/ads/ads-nav";
import { GrowthPageSkeleton } from "@/components/growth/growth-header";

export default function Loading() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-10"><GrowthPageSkeleton blocks={2} /></main>
    </div>
  );
}
