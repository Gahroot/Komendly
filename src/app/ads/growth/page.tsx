import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { AdsNav } from "@/components/ads/ads-nav";
import { GrowthApp } from "@/components/ads/growth/growth-app";
import { getCurrentUser } from "@/lib/auth";
import { requireTeamAccess } from "@/lib/ads/team/server";
import { loadGrowthView } from "@/lib/owner-growth/server";

export const metadata: Metadata = { title: { absolute: "Ozzy's desk" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Owner growth service: approvals, what Ozzy handled, business results, pause. Membership + plan are checked in the DB. */
export default async function GrowthPage() {
  const user = await getCurrentUser();
  if (!user) redirect(`/ads/login?next=${encodeURIComponent("/ads/growth")}`);
  const access = await requireTeamAccess();
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host") ?? "www.komendly.com"}`;
  const view = await loadGrowthView(access, origin);
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        <GrowthApp initial={view} />
      </main>
    </div>
  );
}
