// Ozzy Autopilot card (dashboard + Ad Packs): ON/OFF, next drop, inline focus, last week's ads + video.
// Not eligible: a locked teaser linking to /pricing?utm_source=autopilot, only while Autopilot is on sale (AUTOPILOT_ON_SALE);
// while it is paused for new buyers there is nothing to teach or sell, so the card is not shown.
import Link from "next/link";
import { Lock, PlayCircle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AUTOPILOT_UPGRADE_HREF } from "@/lib/ads/autopilot";
import { AUTOPILOT_ON_SALE } from "@/lib/ads/billing-config";
import { loadAutopilot } from "@/lib/ads/autopilot-server";
import { WEEKLY_FAIL_COPY, WEEKLY_TEASER } from "@/lib/ads/weekly-drop";
import { loadWeeklyFail, weeklyStageFor } from "@/lib/ads/weekly-drop-server";
import { WEEKLY_SWAP_STEPS, WEEKLY_SWAP_TITLE } from "@/lib/ads/launch-guide";
import { AutopilotControls } from "./autopilot-controls";
import { ResultsSummary } from "./results-summary";
import { WeeklyRetryButton } from "./weekly-retry-button";
import { MondayRemakeButton } from "./monday-remake-button";
import { PreviewImage } from "@/components/ads/ad-media";

export async function WeeklyDropCard({ workspace }: { workspace: { id: string; adsPlan: string; subscriptionStatus: string; suspendedAt: Date | null } }) {
  const ap = await loadAutopilot(workspace);
  if (!ap.eligible) {
    if (!AUTOPILOT_ON_SALE) return null;
    return (
      <Card className="border-dashed">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base font-semibold"><Lock aria-hidden className="size-4" /> Ozzy Autopilot <span className="text-xs font-normal text-muted-foreground">OFF</span></CardTitle>
          <CardDescription>{WEEKLY_TEASER}</CardDescription>
        </CardHeader>
        <CardContent>
          <Link href={AUTOPILOT_UPGRADE_HREF} className="inline-flex rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">See what&apos;s included</Link>
        </CardContent>
      </Card>
    );
  }
  const d = ap.lastDrop;
  const done = d ? ["completed", "partial", "failed", "canceled"].includes(d.status) : false;
  // The Monday swap only for someone who downloaded last week's ads; everyone else is pointed to the posting guide first.
  const stage = d && d.ads.length > 0 ? await weeklyStageFor(workspace.id, d.runId).catch(() => "download" as const) : null;
  const fail = d && d.ads.length === 0 ? await loadWeeklyFail(workspace.id, d.runId).catch(() => null) : null;
  return (
    <Card id="weekly-drop" className="scroll-mt-20">
      <CardHeader>
        <CardTitle className="text-base font-semibold">Ozzy Autopilot</CardTitle>
        <CardDescription>{ap.nextDrop}. Fresh ads{ap.includeVideo ? " and a new video" : ""} every week, steered by your focus.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <AutopilotControls enabled={ap.enabled} focus={ap.focus} />
        <ResultsSummary workspaceId={workspace.id} />
        {!d ? (
          <p className="text-sm text-muted-foreground">Your first drop is on its way. Make ads from your website first so Ozzy knows your brand.</p>
        ) : (
          <div className="space-y-2">
            <p className="text-sm font-medium">Last drop: {d.title}</p>
            {d.ads.length === 0 ? (
              fail ? (
                <div className="space-y-2">
                  <p className="text-sm text-muted-foreground" role="status">{fail.thisWeek ? WEEKLY_FAIL_COPY[fail.state] : "That drop's ads didn't come out. Your next drop comes as usual."}</p>
                  {fail.thisWeek && fail.state === "failed_can_try" && <WeeklyRetryButton />}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">{done ? "This drop has no ready ads. Write to nolan@komendly.com and we'll look into it." : "Ozzy is making this week's ads. We'll email you when they're ready."}</p>
              )
            ) : (
              <Link href={d.url} className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {d.ads.map((a) => (
                  <PreviewImage key={a.id} src={a.thumbnailUrl} alt={a.headline} compact className="aspect-[4/5] w-full rounded-lg" />
                ))}
              </Link>
            )}
            {d.video?.status === "not_made" ? (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground" role="status">This week&apos;s video didn&apos;t come out.</p>
                <MondayRemakeButton sessionId={d.video.sessionId} />
              </div>
            ) : null}
            {d.video && d.video.status !== "not_made" ? (
              <Link href={d.video.url} className="inline-flex items-center gap-2 text-sm text-primary hover:underline">
                <PlayCircle aria-hidden className="size-4" /> {d.video.status === "ready" ? "Watch your Monday video" : "Ozzy is making your Monday video"}
              </Link>
            ) : null}
          </div>
        )}
        {stage === "swap" ? (
          <details className="rounded-lg border p-3">
            <summary className="cursor-pointer text-sm font-medium">{WEEKLY_SWAP_TITLE}</summary>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
              {WEEKLY_SWAP_STEPS.map((s) => <li key={s.title}><span className="font-medium text-foreground">{s.title}.</span> {s.text}</li>)}
            </ol>
            <div className="mt-3 flex flex-wrap gap-3 text-sm">
              <Link href="/ads/coach" className="font-medium text-primary hover:underline">Open Ozzy Ad Coach</Link>
              <a href="https://adsmanager.facebook.com/" target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">Open Meta Ads Manager</a>
            </div>
          </details>
        ) : d && stage ? (
          <p className="text-sm">
            <span className="text-muted-foreground">{stage === "first" ? "Your first ads are ready. Download them, then post them with the guide. " : "Download one and post it. "}</span>
            <Link href={`${d.url}#launch-guide`} className="font-medium text-primary hover:underline">Here&apos;s how to post them</Link>
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
