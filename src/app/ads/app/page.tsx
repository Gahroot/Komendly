import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowRight, Zap } from "lucide-react";
import { previewAvailable } from "@/lib/follow-up/preview-server";
import { getCurrentUser } from "@/lib/auth";
import { withQuery } from "@/lib/hub/safe-next";
import { getOrCreateWorkspace, isPaidWorkspace } from "@/lib/ads/workspace";
import { prisma } from "@/lib/prisma";
import { freeTrialAdsFor } from "@/lib/ads/bonus-access";
import { isReferredWorkspace } from "@/lib/ads/bonus-unlock";
import { AUTOPILOT_ON_SALE } from "@/lib/ads/billing-config";
import { HOME_PACKS_FIRST, homeSections } from "@/lib/ads/home-model";
import { bridgeForWorkspace } from "@/lib/studio/bridge-server";
import { StudioBridgeCard } from "@/components/ads/studio-bridge";
import { AdsAccountCard } from "@/components/ads/ads-account-card";
import { AdsNav } from "@/components/ads/ads-nav";
import { AdsRecentRuns } from "@/components/ads/ads-recent-runs";
import { StudioUrlForm } from "@/components/studio/studio-url-form";
import { DeviceCookie } from "@/components/ads/device-cookie";
import { AdDepartmentSection } from "@/components/ads/ad-department/ad-department-section";
import { HomeMoreTools } from "@/components/ads/home-more-tools";
import { loadAdDepartment } from "@/lib/ads/bonuses/server";
import { HomeNextStepCard } from "@/components/ads/home-next-step-card";
import { homeNextStep } from "@/lib/customer-intel/next-action";
import { loadCustomerState } from "@/lib/customer-intel/state-server";
import { WeeklyDropCard } from "@/components/ads/weekly-drop-card";
import { adWatchEnabled } from "@/lib/growth/ad-watch-server";
import { GiveawayEnteredNote } from "@/components/giveaway/giveaway-entered-note";

export const metadata = { title: { absolute: "Home" }, robots: { index: false, follow: false } };

/**
 * Signed-in home: ONE job first (paste your website), then your latest ads and your credits.
 * Everything else (Ozzy Ad Department, Autopilot, the extras) sits below. A brand-new account sees only the heading, the box and one line.
 */
export default async function AdsAppPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await getCurrentUser();
  if (!user) redirect(`/ads/login?next=${encodeURIComponent(withQuery("/ads/app", await searchParams))}`);
  const ws = await getOrCreateWorkspace(user);
  const [bridge, department, adWatchOn, runCount] = await Promise.all([bridgeForWorkspace(ws.id, ws.studioFreeVideos), loadAdDepartment(ws), adWatchEnabled(), prisma.adRun.count({ where: { workspaceId: ws.id } })]);
  const paid = isPaidWorkspace(ws);
  // New account, free pack unused: the page leads with the website box and the free pack (nav "Try free" lands here).
  const freePack = runCount === 0 && !ws.trialUsedAt && !paid ? freeTrialAdsFor(await isReferredWorkspace(ws.id)) : null;
  const [nextStep, lastBrand] = await Promise.all([
    // One "do this next" card for someone with a finished pack (not behind the sys_simplicity flag). Never blocks the page.
    runCount > 0 ? loadCustomerState(ws).then(homeNextStep).catch(() => null) : Promise.resolve(null),
    // Returning customer: their latest saved website is already in the box (a new person's box stays empty for the free pack).
    runCount > 0 && !freePack
      ? prisma.brandProfile.findFirst({ where: { workspaceId: ws.id, runs: { some: { kind: { notIn: ["gift", "nurture"] } } } }, orderBy: { updatedAt: "desc" }, select: { domain: true, name: true } }).catch(() => null)
      : Promise.resolve(null),
  ]);
  const sections = homeSections({ runCount, paid, member: department.member, hasBridge: Boolean(bridge), autopilotOnSale: AUTOPILOT_ON_SALE });
  return (
    <div className="min-h-screen bg-background text-foreground">
      <DeviceCookie />
      <AdsNav signedIn />
      <main className="mx-auto max-w-3xl space-y-8 px-4 pb-16 pt-8 sm:px-6 sm:pt-10">
        <GiveawayEnteredNote userId={user.id} />
        {nextStep ? <HomeNextStepCard action={nextStep} /> : null}

        <section aria-labelledby="home-title" className="text-center">
          <h1 id="home-title" className="font-display text-balance text-[2rem] font-medium leading-[1.08] tracking-[-0.02em] sm:text-5xl">
            {freePack ? `Get ${freePack} free ads` : "Make new ads"}
          </h1>
          {/* Room for Ozzy, who perches on the box from `sm` up (hidden on a phone to keep the box high). */}
          <div className="mt-5 sm:mt-28">
            <StudioUrlForm signedIn variant="home" cta={freePack ? `Get ${freePack} free ads` : lastBrand ? "Make more ads" : undefined} initialUrl={lastBrand?.domain} />
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            {freePack ? "No card needed. " : ""}{lastBrand ? `This is ${lastBrand.name?.trim() || lastBrand.domain}. Type another website to make ads for a different business.` : "Ozzy reads your site, shows you what he found, then designs your ads."}
          </p>
        </section>

        {previewAvailable() && ws.ownerId === user.id ? (
          <Link href="/ads/app/follow-up" className="group flex min-h-16 items-center gap-3 rounded-xl border border-violet-300/25 bg-violet-400/10 p-3.5 text-left transition hover:bg-violet-400/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-300">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-violet-300/15 text-violet-200"><Zap size={17} aria-hidden /></span>
            <span className="min-w-0 grow"><strong className="block text-sm">Try Ozzy follow-up</strong><span className="mt-0.5 block text-xs text-muted-foreground">Start with one product link. No buyer messages sent.</span></span>
            <ArrowRight size={17} className="shrink-0 text-violet-200 transition-transform group-hover:translate-x-0.5" aria-hidden />
          </Link>
        ) : null}

        {sections.map((id) => {
          switch (id) {
            case "latest": return <AdsRecentRuns key={id} expected={Math.min(runCount, HOME_PACKS_FIRST)} />;
            case "credits": return <AdsAccountCard key={id} />;
            // The weekly drop is one per plan and runs for the home workspace, so a client's page doesn't show its switch.
            case "weekly": return ws.parentWorkspaceId ? null : <WeeklyDropCard key={id} workspace={ws} />;
            case "department": return <div key={id} id="your-ad-department" className="scroll-mt-20"><AdDepartmentSection view={department} /></div>;
            case "bridge": return bridge ? <StudioBridgeCard key={id} placement="app_home" data={bridge} /> : null;
            case "more": return <HomeMoreTools key={id} adWatch={adWatchOn ? { email: user.email } : undefined} />;
          }
        })}
      </main>
    </div>
  );
}
