// What the three Ozzy Ad Department pages draw, from plain props (the page loads the data). Same skeleton for all three:
// title, one plain line, ONE primary button, then the result as cards with a Copy on each item. Server-safe: client bits come from bonus-actions.
import Link from "next/link";
import Image from "next/image";
import type { AdPlan, AdsBonusKind, HookLibrary, WebsiteCheckup } from "@/lib/ads/bonuses/contracts";
import { HOOK_LEVEL_LABELS, HOOK_LEVELS } from "@/lib/ads/bonuses/contracts";
import { planAdHref } from "@/lib/ads/bonuses/plan-week";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { GOLD_BUTTON, OZZY_IMAGES, OzzyPageHeader, PANEL, QUIET_BUTTON, WorkingBar } from "../ozzy-page-ui";
import { AutoRefresh, CheckAgainButton, CopyButton, MakeAdButton, PrintButton, RunButton } from "./bonus-actions";
import { AREA_LABELS, DEPARTMENT_COPY, HOOK_LEVEL_EXPLAIN, LOCKED_LINE, NEEDS_FIRST_ADS, PLANS_HREF, siteName, type DepartmentState } from "./department-copy";

export type DepartmentData =
  | { kind: "website_checkup"; data: WebsiteCheckup & { checkedUrl?: string }; rerunOn: string | null }
  | { kind: "ad_plan"; data: AdPlan; runIdByAd: Record<string, string>; /** Which of the 4 weeks is today (null = none to mark). */ currentWeek?: number | null }
  | { kind: "hook_library"; data: HookLibrary };

export interface DepartmentViewProps {
  kind: AdsBonusKind;
  state: DepartmentState;
  /** Present when state is "result". */
  result?: DepartmentData;
  /** "December 1, 2026": when the result was made. */
  madeOn?: string | null;
  /** A fresh version is being made while the old one is shown. */
  refreshing?: boolean;
}

const BACK = (
  <Link href="/ads/app" className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:text-foreground print:hidden">← Back to Ozzy Ad Department</Link>
);

export function DepartmentView({ kind, state, result, madeOn, refreshing }: DepartmentViewProps) {
  const copy = DEPARTMENT_COPY[kind];
  const mood = state === "running" || refreshing ? "working" : state === "result" ? "done" : state === "failed" ? "oops" : "hello";
  return (
    <div className="space-y-6 print:space-y-4">
      <OzzyPageHeader kicker="Ozzy Ad Department" title={copy.title} line={copy.promise} mood={mood} back={BACK} />

      {state === "locked" ? (
        <section className={cn(PANEL, "space-y-4 p-5")}>
          <p className="text-[15px] leading-relaxed">{LOCKED_LINE[kind]}</p>
          <Link href={PLANS_HREF} className={cn(GOLD_BUTTON, "w-full sm:w-auto")}>See the plans</Link>
        </section>
      ) : state === "needs_first_ads" ? (
        <section className={cn(PANEL, "space-y-4 p-5")}>
          <p className="text-[15px] leading-relaxed">{NEEDS_FIRST_ADS[kind]}</p>
          <Link href="/ads/app" className={cn(GOLD_BUTTON, "w-full sm:w-auto")}>Make my first ads</Link>
        </section>
      ) : state === "empty" ? (
        <section className={cn(PANEL, "space-y-4 p-5")}>
          <p className="text-[15px] leading-relaxed">{copy.empty}</p>
          <RunButton kind={kind} label={copy.button} />
        </section>
      ) : state === "running" ? (
        <DepartmentRunning line={copy.running} />
      ) : state === "failed" ? (
        <section role="alert" className="space-y-4 rounded-2xl border border-destructive/50 bg-destructive/10 p-5">
          <p className="font-semibold">Ozzy couldn&apos;t finish this one.</p>
          {kind === "website_checkup" ? (
            <RunButton kind={kind} label="Try again" />
          ) : (
            <>
              <p className="text-sm text-muted-foreground">Ozzy will try again on his own in a few hours.</p>
              <CheckAgainButton />
            </>
          )}
        </section>
      ) : result ? (
        <>
          {refreshing ? <RefreshingBanner kind={kind} /> : null}
          <Result result={result} madeOn={madeOn ?? null} refreshing={Boolean(refreshing)} />
        </>
      ) : null}
    </div>
  );
}

/** Ozzy is working: a real label, a moving bar with no made-up percentage, and the shape of the answer as a skeleton. The page reloads itself. */
export function DepartmentRunning({ line }: { line: string }) {
  return (
    <section role="status" aria-live="polite" aria-busy="true" className={cn(PANEL, "space-y-4 p-5")}>
      <AutoRefresh />
      <div className="flex items-center gap-3">
        <Image src={OZZY_IMAGES.working} alt="" width={48} height={48} unoptimized className="size-12 [image-rendering:pixelated]" />
        <p className="font-display text-xl font-medium">{line}</p>
      </div>
      <WorkingBar />
      <div className="space-y-2" aria-hidden>
        <Skeleton className="h-20 rounded-xl" />
        <Skeleton className="h-20 rounded-xl" />
        <Skeleton className="h-20 rounded-xl" />
      </div>
      <p className="text-sm text-muted-foreground">Usually a few minutes. You can leave this page. It will be here when you come back.</p>
    </section>
  );
}

function RefreshingBanner({ kind }: { kind: AdsBonusKind }) {
  return (
    <div role="status" aria-live="polite" className={cn(PANEL, "flex items-center gap-3 p-3.5 text-sm")}>
      <AutoRefresh />
      <span aria-hidden className="size-2.5 shrink-0 animate-pulse rounded-full bg-[var(--studio-gold)]" />
      <span>{kind === "website_checkup" ? "Ozzy is checking your site again right now." : "Ozzy is making a fresh version. It will replace this one when it's ready."}</span>
    </div>
  );
}

function Result({ result, madeOn, refreshing }: { result: DepartmentData; madeOn: string | null; refreshing: boolean }) {
  if (result.kind === "website_checkup") return <CheckupResult data={result.data} rerunOn={result.rerunOn} madeOn={madeOn} refreshing={refreshing} />;
  if (result.kind === "ad_plan") return <PlanResult data={result.data} runIdByAd={result.runIdByAd} currentWeek={result.currentWeek ?? null} madeOn={madeOn} />;
  return <HooksResult data={result.data} madeOn={madeOn} />;
}

const Label = ({ children }: { children: React.ReactNode }) => <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{children}</p>;

/** A line of text people will paste somewhere, with its own Copy button. */
function CopyBox({ label, text, what }: { label: string; text: string; what: string }) {
  return (
    <div className="rounded-xl border border-[var(--studio-gold)]/25 bg-white/[0.04] p-3">
      <div className="flex items-center justify-between gap-2">
        <Label>{label}</Label>
        <CopyButton text={text} what={what} />
      </div>
      <p className="mt-1.5 whitespace-pre-line text-[15px] leading-relaxed">{text}</p>
    </div>
  );
}

function CheckupResult({ data, rerunOn, madeOn, refreshing }: { data: WebsiteCheckup & { checkedUrl?: string }; rerunOn: string | null; madeOn: string | null; refreshing: boolean }) {
  const site = siteName(data.checkedUrl);
  return (
    <div className="space-y-5">
      <section className={cn(PANEL, "space-y-2 p-5")}>
        {site || madeOn ? <Label>{site ? `Ozzy looked at ${site}` : "Ozzy's check"}{madeOn ? ` on ${madeOn}` : ""}</Label> : null}
        <p className="text-[15px] leading-relaxed">{data.summary}</p>
      </section>
      <ol className="space-y-4">
        {data.fixes.map((f, i) => (
          <li key={f.area} className={cn(PANEL, "break-inside-avoid space-y-3 p-4 sm:p-5")}>
            <div className="flex items-start gap-3">
              <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-[var(--studio-gold)] text-sm font-bold text-[#2a0f10]">{i + 1}</span>
              <div className="min-w-0">
                <h2 className="font-display text-xl font-medium leading-snug">{f.title}</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">{AREA_LABELS[f.area]}</p>
              </div>
            </div>
            <p className="text-[15px] leading-relaxed"><span className="font-medium">What&apos;s wrong: </span>{f.whatsWrong}</p>
            <p className="text-[15px] leading-relaxed"><span className="font-medium">Why it matters: </span>{f.whyItMatters}</p>
            {f.rewrite ? <CopyBox label="Use these words instead" text={f.rewrite} what={`the new words for ${f.title}`} /> : null}
          </li>
        ))}
      </ol>
      <section className="space-y-3 print:hidden">
        {refreshing ? null : rerunOn ? <p className="text-sm text-muted-foreground">You can ask Ozzy for a fresh check on {rerunOn}.</p> : <RunButton kind="website_checkup" label="Run again" variant="quiet" />}
        <p className="text-sm text-muted-foreground">{DEPARTMENT_COPY.website_checkup.resultNote} These are Ozzy&apos;s opinions and tips.</p>
      </section>
    </div>
  );
}

function PlanResult({ data, runIdByAd, currentWeek, madeOn }: { data: AdPlan; runIdByAd: Record<string, string>; currentWeek: number | null; madeOn: string | null }) {
  return (
    <div className="space-y-5">
      <section className={cn(PANEL, "space-y-3 p-5")}>
        {madeOn ? <Label>Made by Ozzy on {madeOn}</Label> : null}
        <p className="text-[15px] leading-relaxed">{data.summary}</p>
        <ul className="list-disc space-y-1 pl-5 text-[15px] leading-relaxed">{data.rules.map((r) => <li key={r}>{r}</li>)}</ul>
      </section>
      <ol className="space-y-4">
        {data.weeks.map((w) => {
          const runId = runIdByAd[w.adId];
          return (
            <li key={w.week} className={cn(PANEL, "break-inside-avoid space-y-3 p-4 sm:p-5", w.week === currentWeek && "border-[var(--studio-gold)]/60")} aria-current={w.week === currentWeek ? "step" : undefined}>
              <div>
                <Label>Week {w.week}{w.week === currentWeek ? " · This week" : ""}</Label>
                <h2 className="font-display mt-0.5 text-xl font-medium leading-snug">{w.adHeadline}</h2>
              </div>
              <p className="text-[15px] leading-relaxed"><span className="font-medium">Why this ad: </span>{w.why}</p>
              <p className="text-[15px] leading-relaxed"><span className="font-medium">A starting budget to try: </span><span className="tabular-nums">${w.dailyBudgetUsd}</span> a day</p>
              <CopyBox label="Post text" text={w.primaryText} what={`the week ${w.week} post text`} />
              <CopyBox label="Headline" text={w.headline} what={`the week ${w.week} headline`} />
              <p className="text-[15px] leading-relaxed"><span className="font-medium">When to judge it: </span>{w.judgeWhen}</p>
              {runId ? <Link href={planAdHref(runId, w.adId)} className={cn(QUIET_BUTTON, "print:hidden")}>See this ad</Link> : null}
            </li>
          );
        })}
      </ol>
      <section className="space-y-3 print:hidden">
        <p className="text-sm text-muted-foreground">{DEPARTMENT_COPY.ad_plan.resultNote} The budget is a suggestion, not a promise of results.</p>
        <PrintButton />
      </section>
    </div>
  );
}

function HooksResult({ data, madeOn }: { data: HookLibrary; madeOn: string | null }) {
  return (
    <div className="space-y-5">
      <section className={cn(PANEL, "space-y-1 p-5")}>
        {madeOn ? <Label>Made by Ozzy on {madeOn}</Label> : null}
        <p className="text-[15px] leading-relaxed">Written for {data.industry}: {data.offer}</p>
        <p className="text-sm text-muted-foreground">Tap Make an ad on a hook to start a new pack of ads from it.</p>
      </section>
      <div className="space-y-3">
        {HOOK_LEVELS.map((lv, idx) => {
          const hooks = data.hooks.filter((h) => h.level === lv);
          const captions = data.captions.filter((c) => c.level === lv);
          return (
            <details key={lv} open={idx === 0} className={cn(PANEL, "group")}>
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 p-4 [&::-webkit-details-marker]:hidden">
                <span className="min-w-0">
                  <span className="font-display block text-xl font-medium leading-snug">{HOOK_LEVEL_LABELS[lv]}</span>
                  <span className="block text-sm text-muted-foreground">{HOOK_LEVEL_EXPLAIN[lv]}</span>
                </span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{hooks.length} hooks · {captions.length} captions</span>
              </summary>
              <div className="space-y-5 border-t border-white/10 p-4">
                <div>
                  <Label>Hooks</Label>
                  <ul className="mt-2 divide-y divide-white/10">
                    {hooks.map((h) => (
                      <li key={h.text} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                        <span className="text-[15px] leading-snug">{h.text}</span>
                        <span className="flex shrink-0 items-start gap-2">
                          <CopyButton text={h.text} what={`the hook: ${h.text}`} />
                          <MakeAdButton hook={h.text} />
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <Label>Captions</Label>
                  <ul className="mt-2 space-y-3">
                    {captions.map((c) => (
                      <li key={c.text} className="rounded-xl border border-[var(--studio-gold)]/25 bg-white/[0.04] p-3">
                        <p className="whitespace-pre-line text-[15px] leading-relaxed">{c.text}</p>
                        <div className="mt-2"><CopyButton text={c.text} what="this caption" /></div>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </details>
          );
        })}
      </div>
      <p className="text-sm text-muted-foreground print:hidden">{DEPARTMENT_COPY.hook_library.resultNote}</p>
    </div>
  );
}
