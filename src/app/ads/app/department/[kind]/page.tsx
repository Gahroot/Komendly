import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getOrCreateWorkspace } from "@/lib/ads/workspace";
import { BONUS_META, BonusKindSchema, type AdPlan, type AdsBonusKind, type HookLibrary, type WebsiteCheckup } from "@/lib/ads/bonuses/contracts";
import { currentPlanWeek } from "@/lib/ads/bonuses/plan-week";
import { loadBonusDetail, trackBonusViewed } from "@/lib/ads/bonuses/server";
import { AdsNav } from "@/components/ads/ads-nav";
import { departmentState } from "@/components/ads/ad-department/department-copy";
import { DepartmentView, type DepartmentData } from "@/components/ads/ad-department/department-view";

export const dynamic = "force-dynamic";

/** Page titles are the plain tool name, with no site name added. */
export async function generateMetadata({ params }: { params: Promise<{ kind: string }> }): Promise<Metadata> {
  const parsed = BonusKindSchema.safeParse((await params).kind);
  return { title: { absolute: parsed.success ? BONUS_META[parsed.data].title : "Your Ad Department" }, robots: { index: false, follow: false } };
}

const DATE_FMT = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const fmtDate = (d: Date) => DATE_FMT.format(d);

/** Does Ozzy have what he needs to start? (a website he has made ads for; for the plan, at least one finished ad). Same questions the Ad Department home asks. */
async function hasWhatHeNeeds(workspaceId: string, kind: AdsBonusKind): Promise<boolean> {
  const brand = await prisma.brandProfile.findFirst({ where: { workspaceId, runs: { some: { kind: { notIn: ["gift"] } } } }, select: { id: true } });
  if (!brand) return false;
  if (kind !== "ad_plan") return true;
  const ads = await prisma.ad.count({ where: { workspaceId, status: "ready", run: { kind: { notIn: ["gift", "nurture"] } } } });
  return ads > 0;
}

export default async function BonusPage({ params }: { params: Promise<{ kind: string }> }) {
  const { kind: raw } = await params;
  const parsed = BonusKindSchema.safeParse(raw);
  if (!parsed.success) notFound();
  const kind = parsed.data;
  const user = await getCurrentUser();
  if (!user) redirect(`/ads/login?next=${encodeURIComponent(`/ads/app/department/${kind}`)}`);
  const ws = await getOrCreateWorkspace(user);
  const detail = await loadBonusDetail(ws, kind);

  let state = departmentState({ member: Boolean(detail), hasData: Boolean(detail?.data), working: Boolean(detail?.working), failed: false, hasWhatHeNeeds: true });
  if (detail && !detail.data && !detail.working) {
    const [row, ready] = await Promise.all([
      prisma.adsBonus.findUnique({ where: { workspaceId_kind: { workspaceId: ws.id, kind } }, select: { status: true } }),
      hasWhatHeNeeds(ws.id, kind),
    ]);
    state = departmentState({ member: true, hasData: false, working: false, failed: row?.status === "failed", hasWhatHeNeeds: ready });
  }

  let result: DepartmentData | undefined;
  if (detail?.data) {
    if (kind === "website_checkup") {
      await trackBonusViewed(ws, user.id, kind, detail.version);
      result = { kind, data: detail.data as WebsiteCheckup & { checkedUrl?: string }, rerunOn: detail.rerunOpensAt && !detail.working ? fmtDate(detail.rerunOpensAt) : null };
    } else if (kind === "ad_plan") {
      const plan = detail.data as AdPlan;
      const [, ads] = await Promise.all([
        trackBonusViewed(ws, user.id, kind, detail.version),
        prisma.ad.findMany({ where: { workspaceId: ws.id, id: { in: plan.weeks.map((w) => w.adId) } }, select: { id: true, runId: true } }),
      ]);
      result = { kind, data: plan, runIdByAd: Object.fromEntries(ads.map((a) => [a.id, a.runId])), currentWeek: currentPlanWeek(detail.generatedAt, new Date()) };
    } else {
      await trackBonusViewed(ws, user.id, kind, detail.version);
      result = { kind, data: detail.data as HookLibrary };
    }
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="print:hidden"><AdsNav signedIn /></div>
      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-10 print:max-w-none print:p-0">
        <DepartmentView kind={kind} state={state} result={result} madeOn={detail?.generatedAt ? fmtDate(detail.generatedAt) : null} refreshing={Boolean(detail?.data && detail.working)} />
      </main>
    </div>
  );
}
