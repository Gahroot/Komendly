"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Bell, Gauge, Hand, ImageIcon, Mail, Pause, Play, PlugZap, Rocket, Undo2, UserRound, X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import type { FeedIcon, FeedItem, FeedTone } from "@/lib/ads/running/activity";
import { ALERT_REASONS, type AlertsPref } from "@/lib/ads/running/alerts";
import type { FeedView } from "@/lib/ads/running/feed-server";
import { dayAndTime, clockTime, dayGroup, type DayGroup } from "@/lib/ads/running/time";
import { api } from "./api";
import { useRunningShell } from "./running-shell";
import { useTimeZone } from "./use-time-zone";

const ICONS: Record<FeedIcon, LucideIcon> = { pause: Pause, play: Play, gauge: Gauge, rocket: Rocket, image: ImageIcon, alert: AlertTriangle, plug: PlugZap, user: UserRound, hand: Hand, x: X, undo: Undo2, mail: Mail };
const TONE: Record<FeedTone, string> = {
  good: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
  neutral: "bg-muted text-muted-foreground",
  warn: "bg-amber-400/20 text-amber-600 dark:text-amber-300",
  bad: "bg-destructive/15 text-destructive",
};
const GROUPS: DayGroup[] = ["Today", "Yesterday", "Earlier"];

/** What you and Ozzy did, newest first, one sentence a row. Above it, once, the choice to get an email when Ozzy needs you. */
export function ActivityApp({ initial, nowIso }: { initial: FeedView; nowIso: string }) {
  // Group in the reader's own time zone, but only after mount: the first client render has to match the server's.
  const tz = useTimeZone();
  const now = useMemo(() => new Date(nowIso), [nowIso]);
  const groups = useMemo(() => GROUPS.map((g) => ({ g, items: initial.items.filter((i) => dayGroup(i.at, now, tz) === g) })).filter((x) => x.items.length), [initial.items, now, tz]);

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
      <header className="space-y-2">
        <h1 className="font-display text-balance text-3xl font-medium tracking-[-0.02em] sm:text-4xl">Activity</h1>
        <p className="text-pretty text-lg text-muted-foreground">What you and Ozzy did with your ads, newest first.</p>
      </header>

      <AlertsCard initial={initial.alerts} />

      {groups.length === 0 ? (
        <EmptyState icon={Rocket} title="Nothing yet." description="Everything you and Ozzy do with your ads shows up here, one line each." action={{ label: "Go to Running ads", href: "/ads/running" }} />
      ) : (
        groups.map(({ g, items }) => (
          <section key={g} aria-labelledby={`feed-${g}`} className="space-y-2">
            <h2 id={`feed-${g}`} className="rounded-lg bg-muted/60 px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{g}</h2>
            <ul className="space-y-2">
              {items.map((i) => <Row key={i.id} item={i} when={g === "Earlier" ? dayAndTime(i.at, tz) : clockTime(i.at, tz)} />)}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

function Row({ item, when }: { item: FeedItem; when: string }) {
  const Icon = ICONS[item.icon];
  return (
    <li className="flex items-start gap-3 rounded-2xl border border-border bg-card/50 p-3.5">
      <span aria-hidden className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", TONE[item.tone])}><Icon className="size-5" /></span>
      <div className="min-w-0 flex-1">
        <p className="break-words text-[15px] leading-snug"><strong className="font-semibold">{item.actor}</strong> {item.text}</p>
        <time dateTime={item.at} suppressHydrationWarning className="mt-0.5 block text-xs text-muted-foreground">{when}</time>
      </div>
    </li>
  );
}

/** Opt in to alert emails. The setting is saved; nothing is sent yet, and the card says so. */
function AlertsCard({ initial }: { initial: FeedView["alerts"] }) {
  const [pref, setPref] = useState<AlertsPref | null>(initial.pref);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { toast } = useRunningShell();
  const ex = initial.example;

  const save = async (mode: AlertsPref) => {
    setBusy(true); setError(null);
    const r = await api<{ ok: boolean }>("/api/ads/running/alerts", { method: "PUT", body: JSON.stringify({ mode }) });
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setPref(mode);
    toast({ message: mode === "email" ? "Saved. You'll get these by email." : "Okay. No alert emails." });
  };

  if (pref === "email") {
    return (
      <section aria-label="Email alerts" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-border bg-card/50 p-4">
        <Bell aria-hidden className="size-5 text-primary" />
        <p className="min-w-0 flex-1 text-[15px]"><strong className="font-semibold">Email alerts are on</strong>{initial.email ? <> for <span className="break-words">{initial.email}</span></> : null}.
          {initial.sending ? "" : " Emails aren't switched on yet, so nothing is sent for now."}</p>
        <Button variant="ghost" disabled={busy} onClick={() => void save("off")} className="min-h-11 text-muted-foreground">Turn off</Button>
        {error && <p role="alert" className="w-full text-sm text-destructive">{error}</p>}
      </section>
    );
  }
  if (pref === "off") {
    return (
      <section aria-label="Email alerts" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-border bg-card/50 p-4">
        <Bell aria-hidden className="size-5 text-muted-foreground" />
        <p className="min-w-0 flex-1 text-[15px] text-muted-foreground">Alert emails are off.</p>
        <Button variant="outline" disabled={busy} onClick={() => void save("email")} className="min-h-11">Email me</Button>
        {error && <p role="alert" className="w-full text-sm text-destructive">{error}</p>}
      </section>
    );
  }
  return (
    <section aria-labelledby="alerts-h" className="space-y-4 rounded-2xl border border-border bg-card/50 p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary"><Bell className="size-5" /></span>
        <div className="space-y-1">
          <h2 id="alerts-h" className="font-display text-xl font-medium">Want an email when Ozzy needs you?</h2>
          <p className="text-[15px] text-muted-foreground">So you don&apos;t have to keep checking. Only these, never marketing:</p>
        </div>
      </div>
      <ul className="list-disc space-y-1 pl-10 text-[15px]">{ALERT_REASONS.map((r) => <li key={r}>{r}</li>)}</ul>
      <figure className="rounded-xl border border-border bg-background/70 p-3.5">
        <figcaption className="mb-1.5 text-xs font-medium uppercase tracking-wider text-muted-foreground">{ex.real ? "An email like this, about something waiting for you now" : "An email would look like this (example)"}</figcaption>
        <p className="text-sm font-semibold">{ex.subject}</p>
        <p className="mt-1 text-[15px] leading-snug">{ex.line}</p>
        <p className="mt-2 inline-flex rounded-lg bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground">{ex.button}</p>
      </figure>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={busy} onClick={() => void save("email")} className="min-h-11">Email me</Button>
        <Button variant="ghost" disabled={busy} onClick={() => void save("off")} className="min-h-11 text-muted-foreground">Not now</Button>
      </div>
      {!initial.sending && <p className="text-xs text-muted-foreground">These emails aren&apos;t switched on yet. If you choose Email me, we save your choice and start when they are. New-lead emails from a lead form already go out. <Link href="/ads/running/approvals" className="underline underline-offset-4">See what&apos;s waiting now</Link>.</p>}
    </section>
  );
}
