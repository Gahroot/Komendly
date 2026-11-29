import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { withQuery } from "@/lib/hub/safe-next";
import { getOrCreateWorkspace, isPaidWorkspace } from "@/lib/ads/workspace";
import { prisma } from "@/lib/prisma";
import { freeTrialAdsFor } from "@/lib/ads/bonus-access";
import { isReferredWorkspace } from "@/lib/ads/bonus-unlock";
import { bridgeForWorkspace } from "@/lib/studio/bridge-server";
import { StudioBridgeCard } from "@/components/ads/studio-bridge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AdsAccountCard } from "@/components/ads/ads-account-card";
import { AdsBrandList } from "@/components/ads/ads-brand-list";
import { AdsNav } from "@/components/ads/ads-nav";
import { AdsRecentRuns } from "@/components/ads/ads-recent-runs";
import { AdsUrlForm } from "@/components/ads/ads-url-form";
import { StudioOzzySlot } from "@/components/studio/studio-ozzy-slot";
import { DeviceCookie } from "@/components/ads/device-cookie";
import { AdDepartmentSection } from "@/components/ads/ad-department/ad-department-section";
import { loadAdDepartment } from "@/lib/ads/bonuses/server";
import { CoachCard } from "@/components/ads/coach/coach-card";
import { WeeklyDropCard } from "@/components/ads/weekly-drop-card";
import { AdWatchOptin } from "@/components/growth/ad-watch-optin";
import { adWatchEnabled } from "@/lib/growth/ad-watch-server";

export const metadata = { title: "Home", robots: { index: false, follow: false } };

export default async function AdsAppPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser();
  if (!user) redirect(`/ads/login?next=${encodeURIComponent(withQuery("/ads/app", await searchParams))}`);
  const ws = await getOrCreateWorkspace(user);
  const [bridge, department, adWatchOn, runCount] = await Promise.all([bridgeForWorkspace(ws.id, ws.studioFreeVideos), loadAdDepartment(ws), adWatchEnabled(), prisma.adRun.count({ where: { workspaceId: ws.id } })]);
  // New account, free pack unused: the page leads with the website box and the free pack (nav "Try free" lands here).
  const freePack = runCount === 0 && !ws.trialUsedAt && !isPaidWorkspace(ws) ? freeTrialAdsFor(await isReferredWorkspace(ws.id)) : null;
  return (
    <div className="min-h-screen bg-background text-foreground">
      <DeviceCookie />
      <AdsNav signedIn />
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{freePack ? `Get ${freePack} free ads` : "Your ads"}</h1>
          <p className="text-sm text-muted-foreground">{freePack ? "Paste your website below. No card needed." : "Start a new run or pick up where you left off."}</p>
        </div>
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            <Card className="relative overflow-visible">
              <div className="pointer-events-none absolute -top-[76px] right-4 hidden sm:block [&>*]:pointer-events-auto"><StudioOzzySlot greet size={96} /></div>
              <CardHeader>
                <CardTitle className="text-base font-semibold">{freePack ? "Your free ad pack is waiting" : "Make new ads"}</CardTitle>
                <CardDescription>{freePack ? `Paste your website. Ozzy reads it and makes ${freePack} ads in your brand.` : "Paste a website. Ozzy reads it, shows you what he found, then designs your ads."}</CardDescription>
              </CardHeader>
              <CardContent><AdsUrlForm signedIn cta={freePack ? `Get ${freePack} free ads` : undefined} /></CardContent>
            </Card>
            <WeeklyDropCard workspace={ws} />
            <AdsRecentRuns />
            <div id="your-ad-department" className="scroll-mt-20"><AdDepartmentSection view={department} /></div>
            {bridge && <StudioBridgeCard placement="app_home" data={bridge} />}
          </div>
          <div className="space-y-6">
            <AdsAccountCard />
            <CoachCard />
            {adWatchOn && <AdWatchOptin source="dashboard" tone="app" defaultEmail={user.email} title="Competitor ad watch" description="Get your competitors' new Facebook ads by email every Monday, each with a one-tap &quot;Make my version&quot;. Free; skipped when nothing is new." className="bg-card" />}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center justify-between text-base font-semibold">
                  Brand profiles
                  <Button asChild variant="ghost" size="sm"><Link href="/ads/brands">View all</Link></Button>
                </CardTitle>
              </CardHeader>
              <CardContent><AdsBrandList limit={3} /></CardContent>
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}
