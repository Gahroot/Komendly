import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdsNav } from "@/components/ads/ads-nav";
import { GrowthHeader } from "@/components/growth/growth-header";
import { ShowcaseClosed, ShowcaseEmpty, ShowcaseFlow } from "@/components/growth/showcase-flow";
import { showcaseAdsFrom } from "@/components/growth/showcase-ads";
import { getCurrentUser } from "@/lib/auth";
import { getOrCreateWorkspace } from "@/lib/ads/workspace";
import { BASE, mineShowcase, publishEnabled } from "@/lib/growth/creative-hubs-server";
import { prisma } from "@/lib/prisma";

export const metadata: Metadata = { title: { absolute: "Public showcase" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const adSelect = { id: true, headline: true, createdAt: true, visualBrief: true, assets: { select: { id: true, ratio: true, mime: true } }, run: { select: { brandProfile: { select: { name: true } } } } } as const;

export default async function Page() {
  const user = await getCurrentUser();
  if (!user) redirect("/ads/login?next=/ads/showcase");
  const ws = await getOrCreateWorkspace(user);
  const open = await publishEnabled();
  const mine = open ? await mineShowcase(ws.id) : null;
  const [recent, saved] = open
    ? await Promise.all([
        // Same list as before: the newest 24 finished ads from normal packs; plus any ad already in a saved showcase.
        prisma.ad.findMany({ where: { workspaceId: ws.id, status: "ready", run: { kind: "standard" } }, orderBy: { createdAt: "desc" }, take: 24, select: adSelect }),
        mine?.adIds.length ? prisma.ad.findMany({ where: { id: { in: mine.adIds }, workspaceId: ws.id, status: "ready" }, select: adSelect }) : Promise.resolve([]),
      ])
    : [[], []];
  const { ads, defaultTitle } = showcaseAdsFrom([...recent, ...saved]);
  const saveable = mine ? { slug: mine.slug, title: mine.title, blurb: mine.blurb, adIds: mine.adIds.filter((id) => ads.some((a) => a.id === id)), enabled: mine.enabled, botd: mine.botd } : null;
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <main className="mx-auto max-w-2xl space-y-6 px-4 py-8 sm:px-6 sm:py-10">
        <GrowthHeader title="Show your ads" lead="Pick the ads you like best and share one public page. Nothing goes public until you press Publish." />
        {!open ? <ShowcaseClosed /> : ads.length === 0 ? <ShowcaseEmpty /> : <ShowcaseFlow ads={ads} initial={saveable} defaultTitle={defaultTitle} baseUrl={BASE()} />}
      </main>
    </div>
  );
}
