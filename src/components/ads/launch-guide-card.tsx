"use client";

import { openSavePack } from "./save-pack-dialog";
import { withKomendlyTags } from "@/lib/ads/attribution";
import { useEffect, useRef } from "react";
import Image from "next/image";
import { ChevronDown, Download, ExternalLink, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AdGoalValue } from "@/lib/ads/contracts";
import { ADS_MANAGER_URL, LAUNCH_GUIDE_GOOD, LAUNCH_GUIDE_SIZES, LAUNCH_GUIDE_TITLE, launchGuideSteps } from "@/lib/ads/launch-guide";
import { track } from "@/lib/analytics/track";
import { CopyButton } from "./copy-buttons";
import { useDownloadGate } from "./download-gate";

/** Opens the guide (it may have been closed) and scrolls to it. Used by the "How to run these" button and the after-download card. */
export function openLaunchGuide(runId?: string, placement = "pack_link"): void {
  const el = document.getElementById("launch-guide");
  if (!el) return;
  const details = el.querySelector("details");
  if (details && !details.open) {
    details.open = true;
    track("launch_guide_opened", { run_id: runId ?? "billing", placement });
  }
  el.scrollIntoView({ behavior: "smooth", block: "start" });
}

/**
 * Ozzy walks them through posting the ads on Meta (open by default). Results page: with runId (download button).
 * Billing page (Ozzy Ad Department): without runId, the guide only.
 */
export function LaunchGuideCard({ runId, ready = 0, defaultOpen = true, goal, resolvedGoal, url }: { runId?: string; ready?: number; defaultOpen?: boolean; /** The pack's goal: a known one turns "Pick Sales or Leads" into the one answer. */ goal?: AdGoalValue | null; resolvedGoal?: AdGoalValue | null; /** The pack's website: shown in the "add your ads" step with a Copy button. */ url?: string | null }) {
  const steps = launchGuideSteps({ goal, resolvedGoal });
  const gate = useDownloadGate();
  // The "How to run these on Facebook" link at the top of the pack page points here: open the guide when it is followed.
  const details = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const openIfLinked = () => {
      if (window.location.hash === "#launch-guide" && details.current) details.current.open = true;
    };
    openIfLinked();
    window.addEventListener("hashchange", openIfLinked);
    return () => window.removeEventListener("hashchange", openIfLinked);
  }, []);
  return (
    <section id="launch-guide" className="studio-frame relative scroll-mt-24 overflow-hidden rounded-3xl p-5 sm:p-7" aria-labelledby="launch-guide-title">
      <div aria-hidden className="pointer-events-none absolute -right-16 -top-20 size-64 rounded-full bg-[var(--studio-violet)]/20 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-24 -left-10 size-56 rounded-full bg-[var(--studio-gold)]/10 blur-3xl" />
      <details ref={details} open={defaultOpen} className="group relative">
        <summary onClick={(e) => { if (!(e.currentTarget.parentElement as HTMLDetailsElement).open) track("launch_guide_opened", { run_id: runId ?? "billing", placement: "summary" }); }} className="flex min-h-11 cursor-pointer list-none items-start gap-4 [&::-webkit-details-marker]:hidden">
          <Image src="/brand/ozzy-explorer-focused.png" alt="" width={80} height={80} unoptimized className="size-16 shrink-0 [image-rendering:pixelated] sm:size-20" />
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">Next step, with Ozzy</p>
            <h2 id="launch-guide-title" className="font-display mt-1.5 text-balance text-2xl font-medium leading-tight tracking-[-0.02em] sm:text-[1.75rem]">{LAUNCH_GUIDE_TITLE}</h2>
            <p className="mt-2 text-sm text-muted-foreground sm:text-base">Facebook and Instagram, six steps, no ad agency needed. I&apos;ll keep it simple.</p>
          </div>
          <ChevronDown className="mt-2 size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        <ol className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {steps.map((s, i) => (
            <li key={s.title} className="rounded-2xl border border-[var(--border)] bg-white/[0.04] p-4">
              <span className="font-display flex size-8 items-center justify-center rounded-full bg-[var(--studio-gold)] text-sm font-semibold text-[var(--studio-ink)]">{i + 1}</span>
              <h3 className="mt-3 font-medium">{s.title}</h3>
              <p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">{s.text}</p>
              {s.links && (
                <p className="mt-2 flex flex-col gap-1 text-sm">
                  {s.links.map((l) => <a key={l.href} href={l.href} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1 font-medium text-primary hover:underline">{l.label} <ExternalLink className="size-3.5" aria-hidden /></a>)}
                </p>
              )}
              {s.id === "ads" && url && (
                <div className="mt-2 space-y-1">
                  <p className="text-sm [overflow-wrap:anywhere]">Your website link: <a href={url} target="_blank" rel="noreferrer" className="font-medium text-primary hover:underline">{url}</a></p>
                  <CopyButton text={runId ? withKomendlyTags(url, { medium: "export", adId: runId }) : url} label="Copy my website link" />
                  {runId && <p className="text-xs text-muted-foreground">The copied link is tagged so your store can show which sales came from these ads.</p>}
                </div>
              )}
              {s.id === "wait" && (
                <Button asChild variant="outline" className="mt-3 h-auto min-h-11 w-full whitespace-normal text-sm">
                  <a href="/ads/coach"><MessageCircle aria-hidden /> Send Ozzy a screenshot of your results</a>
                </Button>
              )}
            </li>
          ))}
        </ol>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <div className="rounded-2xl border border-[var(--border)] bg-white/[0.04] p-4">
            <h3 className="font-medium">Which size goes where</h3>
            <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
              {LAUNCH_GUIDE_SIZES.map((z) => <li key={z.ratio}><span className="font-medium text-foreground">{z.ratio}</span> · {z.where}</li>)}
            </ul>
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-white/[0.04] p-4">
            <h3 className="font-medium">What good looks like after 4 days</h3>
            <ul className="mt-2 list-disc space-y-1.5 pl-4 text-sm text-muted-foreground">
              {LAUNCH_GUIDE_GOOD.map((g) => <li key={g}>{g}</li>)}
            </ul>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap gap-3">
          {runId && ready > 0 && (
            <Button asChild className="h-auto min-h-11">
              <a href={`/api/ads/runs/${runId}/download`} onClick={(e) => {
                if (gate.locked) {
                  e.preventDefault();
                  return gate.open();
                }
                if (e.defaultPrevented) return; // in-app-save.tsx took it
                if (openSavePack({ runId })) return e.preventDefault();
                track("ad_downloaded", { run_id: runId, scope: "all", ready, placement: "launch_guide" });
              }}>
                <Download className="size-4" /> Download all + ad text
              </a>
            </Button>
          )}
          <Button asChild variant="outline" className="h-auto min-h-11">
            <a href={`${ADS_MANAGER_URL}/`} target="_blank" rel="noreferrer">Open Meta Ads Manager <ExternalLink className="size-3.5" /></a>
          </Button>
        </div>
      </details>
    </section>
  );
}
