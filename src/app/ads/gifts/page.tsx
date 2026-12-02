import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdsNav } from "@/components/ads/ads-nav";
import { GIFT_EXPLAIN, GIFT_EXPLAIN_MORE } from "@/components/growth/gift-model";
import { GiftList } from "@/components/growth/gift-list";
import { GrowthHeader } from "@/components/growth/growth-header";
import { getCurrentUser } from "@/lib/auth";

export const metadata: Metadata = { title: { absolute: "Gift packs" }, robots: { index: false, follow: false } };

export default async function GiftsPage() {
  if (!(await getCurrentUser())) redirect("/ads/login?next=/ads/gifts");
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <main className="mx-auto max-w-2xl space-y-6 px-4 py-8 sm:px-6 sm:py-10">
        <GrowthHeader title="Gift packs" lead={<>{GIFT_EXPLAIN} {GIFT_EXPLAIN_MORE}</>} />
        <GiftList />
      </main>
    </div>
  );
}
