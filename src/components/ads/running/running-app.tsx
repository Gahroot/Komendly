"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink, Loader2, Megaphone, Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { InlineError } from "@/components/ui/inline-error";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { fromMinorUnits } from "@/lib/ads/meta/publish-options";
import type { RunningCampaign, RunningView } from "@/lib/ads/running/contracts";
import { limitLine, paceLine } from "@/lib/ads/running/limit";
import { STATE_LABEL } from "@/lib/ads/running/state";
import { budgetLine, campaignLine, cardAction, numberTiles } from "@/lib/ads/running/view-model";
import { SUPPORT_MAILTO } from "@/lib/support";
import { api } from "./api";
import { useReconnected, useRunningShell } from "./running-shell";

type OkView = Extract<RunningView, { access: "ok" }> & { headline?: string };
type Note = { kind: "ok" | "error"; text: string } | null;

const DOT: Record<RunningCampaign["state"], string> = {
  running: "bg-emerald-400", starting: "bg-amber-400", in_review: "bg-amber-400", paused: "bg-muted-foreground", paused_by_limit: "bg-destructive",
  problem: "bg-destructive", ended: "bg-muted-foreground", unknown: "bg-muted-foreground",
};

/** The owner's ads on Facebook and Instagram: what is running, what it brought, the monthly limit, and a pause button. Phone first. */
export function RunningApp({ initial }: { initial: RunningView & { headline?: string } }) {
  const [view, setView] = useState<RunningView & { headline?: string }>(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<Note>(null);

  const reload = useCallback(async () => {
    const r = await api<RunningView & { headline?: string }>("/api/ads/running");
    if (r.ok) setView(r.data);
    else setNote({ kind: "error", text: r.error });
  }, []);

  const { toast, setReconnect } = useRunningShell();
  // The shell's banner reconnects Facebook; when it's done, read everything again.
  useReconnected(() => void reload());
  useEffect(() => { if (view.access === "ok") setReconnect(view.reconnect); }, [view, setReconnect]);

  const run = async (key: string, fn: () => Promise<{ ok: boolean; error?: string; text?: string }>) => {
    setBusy(key); setNote(null);
    try {
      const r = await fn();
      setNote(r.ok ? (r.text ? { kind: "ok", text: r.text } : null) : { kind: "error", text: r.error ?? "Something went wrong." });
      await reload();
    } finally {
      setBusy(null);
    }
  };

  if (view.access === "upgrade") {
    return (
      <EmptyState icon={Megaphone} title="Running ads is part of the paid plan." description="Pick your ads, publish them, and Ozzy keeps them running within your monthly limit."
        action={{ label: "See plans", href: "/ads/billing" }} />
    );
  }
  const v = view;
  const readOk = !v.readError;
  const tiles = numberTiles(v.totals, v.currency, readOk && v.campaigns.length > 0);
  const limitReached = v.limit?.level === "reached";
  const anyPausable = v.campaigns.some((c) => cardAction(c, { canResume: v.canResume, limitReached })?.kind === "pause" && c.state !== "unknown");

  const call = (url: string, body: unknown) => api<{ ok: boolean; failed?: string[]; paused?: string[] }>(url, { method: "POST", body: JSON.stringify(body) });
  const nameOf = (id: string) => v.campaigns.find((c) => c.campaignId === id)?.name ?? "your campaign";

  /** Undo for a pause = turn the same campaign(s) back on. Only offered when turning on is allowed (owner, limit set, room left). */
  const turnOn = async (ids: string[]) => {
    for (const id of ids) {
      const r = await call("/api/ads/running/resume", { campaignId: id });
      if (!r.ok) { await reload(); return { ok: false as const, error: r.error }; }
    }
    await reload();
    return { ok: true as const, text: ids.length > 1 ? "Your ads are back on. Facebook may check them again first." : "It's back on. Facebook may check it again first." };
  };
  const turnOff = async (id: string) => {
    const r = await call("/api/ads/running/pause", { campaignId: id });
    await reload();
    return r.ok && r.data.ok ? { ok: true as const, text: "Paused again." } : { ok: false as const, error: r.ok ? "We couldn't pause it. Try again." : r.error };
  };

  const allTeamManaged = v.campaigns.length > 0 && v.campaigns.every((c) => c.teamManaged);
  const teamIds = new Set(v.campaigns.filter((c) => c.teamManaged).map((c) => c.campaignId));

  const pause = (campaignId: string | "all") => run(`pause:${campaignId}`, async () => {
    const ids = campaignId === "all" ? v.campaigns.filter((c) => cardAction(c, { canResume: v.canResume, limitReached })?.kind === "pause").map((c) => c.campaignId) : [campaignId];
    const r = await call("/api/ads/running/pause", campaignId === "all" ? { all: true } : { campaignId });
    if (!r.ok) return { ok: false, error: r.error };
    if (!r.data.ok) return { ok: false, error: "We couldn't pause everything. Try again, or pause it in Ads Manager." };
    const failed = new Set(r.data.failed ?? []);
    const done = ids.filter((id) => !failed.has(id));
    const undoable = done.filter((id) => !teamIds.has(id));
    toast({
      message: campaignId === "all" ? "Your ads are paused. Facebook can take a few minutes to stop them." : `Paused “${nameOf(campaignId)}”. Facebook can take a few minutes to stop it.`,
      undo: v.canResume && undoable.length ? () => turnOn(undoable) : undefined,
    });
    return { ok: true };
  });
  const resume = (campaignId: string) => run(`resume:${campaignId}`, async () => {
    const r = await call("/api/ads/running/resume", { campaignId });
    if (!r.ok) return { ok: false, error: r.error };
    toast({ message: `Turning “${nameOf(campaignId)}” back on. Facebook may check it again first.`, undo: () => turnOff(campaignId) });
    return { ok: true };
  });

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-6 sm:px-6 sm:py-10">
      <header className="space-y-2">
        <h1 className="font-display text-balance text-3xl font-medium tracking-[-0.02em] sm:text-4xl">Running ads</h1>
        <Link className="inline-block text-primary underline underline-offset-4 focus-visible:outline-2" href="/ads/meta">Manage Meta account and budget</Link>
        {v.headline && <p className="text-pretty text-lg text-muted-foreground">{v.headline}</p>}
      </header>

      {!v.reconnect && v.readError && <InlineError message={`${v.readError} Your ads are not affected.`} onRetry={() => void reload()} />}

      <div aria-live="polite">
        {note && <p role={note.kind === "error" ? "alert" : "status"} className={cn("rounded-xl border px-4 py-3 text-[15px]", note.kind === "error" ? "border-destructive/40 bg-destructive/10" : "border-border bg-card/50")}>{note.text}</p>}
      </div>

      {tiles.length > 0 && (
        <dl className={cn("grid gap-3", tiles.length === 1 ? "grid-cols-1" : "grid-cols-3")}>
          {tiles.map((t) => (
            <div key={t.label} className="rounded-2xl border border-border bg-card/50 p-3 sm:p-4">
              <dd className="font-display text-2xl tabular-nums sm:text-3xl">{t.value}</dd>
              <dt className="mt-1 text-xs text-muted-foreground sm:text-sm">{t.label}</dt>
            </div>
          ))}
        </dl>
      )}

      {v.campaigns.length > 0 && (
        allTeamManaged && v.teamLimit
          ? (
            <section aria-labelledby="limit-h" className="space-y-3 rounded-2xl border border-border bg-card/50 p-4 sm:p-5">
              <h2 id="limit-h" className="font-display text-xl font-medium">Monthly limit</h2>
              <p className="text-[15px]">
                Growth Autopilot keeps your ad spend under <strong className="font-semibold tabular-nums">{money(v.teamLimit.monthlyLimitMinor, v.teamLimit.currency)} a month</strong>.
              </p>
              <Button asChild variant="outline" className="min-h-11">
                <Link href="/ads/team">Manage limit in Marketing team</Link>
              </Button>
            </section>
          )
          : <LimitCard v={v} onSaved={reload} />
      )}

      {v.campaigns.length === 0 ? (
        <EmptyState icon={Megaphone} title="Your ads aren't on yet." description="Pick the ads you like from your pack and tap Publish to Meta. Ozzy puts them on Facebook and Instagram, and you can pause them here any time."
          action={{ label: "Set up Meta ads", href: "/ads/meta" }} />
      ) : (
        <section aria-labelledby="campaigns-h" className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="campaigns-h" className="font-display text-xl font-medium">Your campaigns</h2>
            {anyPausable && (
              <Button variant="outline" disabled={busy !== null} onClick={() => void pause("all")} className="min-h-11">
                {busy === "pause:all" ? <Loader2 className="animate-spin" /> : <Pause />} Pause all my ads
              </Button>
            )}
          </div>
          <ul className="space-y-3">
            {v.campaigns.map((c) => {
              const action = cardAction(c, { canResume: v.canResume, limitReached });
              const budget = budgetLine(c, v.currency);
              return (
                <li key={c.campaignId} className="space-y-3 rounded-2xl border border-border bg-card/50 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="break-words font-medium">{c.name}</p>
                      <p className="mt-0.5 text-sm text-muted-foreground">{c.ads} {c.ads === 1 ? "ad" : "ads"} in {c.adSets} {c.adSets === 1 ? "ad set" : "ad sets"}{budget ? ` · ${budget}` : ""}</p>
                    </div>
                    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border px-2.5 py-1 text-xs"><span aria-hidden className={cn("size-2 rounded-full", DOT[c.state])} />{STATE_LABEL[c.state]}</span>
                  </div>
                  <p className="text-sm">{campaignLine(c, v.currency)}</p>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    {action?.kind === "pause" && (
                      <Button variant="outline" disabled={busy !== null} onClick={() => void pause(c.campaignId)} className="min-h-11">
                        {busy === `pause:${c.campaignId}` ? <Loader2 className="animate-spin" /> : <Pause />} Pause
                      </Button>
                    )}
                    {action?.kind === "resume" && (
                      <Button disabled={busy !== null || !!action.disabledReason} onClick={() => void resume(c.campaignId)} className="min-h-11">
                        {busy === `resume:${c.campaignId}` ? <Loader2 className="animate-spin" /> : <Play />} Turn back on
                      </Button>
                    )}
                    {action?.kind === "team" && (
                      <Button asChild className="min-h-11">
                        <Link href="/ads/team"><Play /> Resume in Marketing team</Link>
                      </Button>
                    )}
                    {c.adsManagerUrl && (
                      <a href={c.adsManagerUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">
                        Open in Ads Manager <ExternalLink className="size-3.5" aria-hidden />
                      </a>
                    )}
                  </div>
                  {action?.kind === "resume" && action.disabledReason && <p className="text-sm text-muted-foreground">{action.disabledReason}</p>}
                  {c.state === "paused_by_limit" && !limitReached && <p className="text-sm text-muted-foreground">Stopped at your monthly limit. It turns back on by itself when there is room again.</p>}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <p className="text-xs text-muted-foreground">
        Numbers come straight from Facebook and can run a day behind. They count what Facebook credits to your ads. Komendly can&apos;t promise any sales or leads.
        Need help? <a href={SUPPORT_MAILTO} className="underline underline-offset-4">Ask us</a>.
      </p>
    </div>
  );
}

/** The monthly limit: the meter, the one sentence under it, and a field to change it. With no limit set the field is open and prefilled. */
function LimitCard({ v, onSaved }: { v: OkView; onSaved: () => Promise<void> }) {
  const limit = v.limit;
  const [editing, setEditing] = useState(!limit);
  const [value, setValue] = useState(String(limit ? Math.round(fromMinorUnits(limit.monthlyLimitMinor, v.currency)) : v.suggestedLimitMajor));
  const [restart, setRestart] = useState(limit?.restartNextMonth ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true); setError(null);
    const r = await api<{ ok: boolean }>("/api/ads/running/limit", { method: "PUT", body: JSON.stringify({ limit: value.trim(), restartNextMonth: restart, currency: v.currency }) });
    setSaving(false);
    if (!r.ok) { setError(r.error); return; }
    setEditing(false);
    await onSaved();
  };

  const level = limit?.level ?? "ok";
  return (
    <section aria-labelledby="limit-h" className="space-y-3 rounded-2xl border border-border bg-card/50 p-4 sm:p-5">
      <h2 id="limit-h" className="font-display text-xl font-medium">Monthly limit</h2>
      {limit && limit.spentMinor !== null && !editing && (
        <>
          <p className="font-display text-2xl tabular-nums"><span>{money(limit.remainingMinor, v.currency)} left</span> <span className="text-base text-muted-foreground">of {money(limit.monthlyLimitMinor, v.currency)} in {v.monthLabel}</span></p>
          <Progress value={limit.pct} aria-label={`${limit.pct}% of your monthly limit used`}
            className={cn("h-3", level === "reached" ? "bg-destructive/20 [&_[data-slot=progress-indicator]]:bg-destructive" : level === "near" ? "bg-amber-400/20 [&_[data-slot=progress-indicator]]:bg-amber-400" : "")} />
          <p className="text-[15px]">{level === "ok"
            ? (paceLine(limit.remainingMinor, v.daysLeft, v.currency) ?? `Your ads stop when the ${money(limit.monthlyLimitMinor, v.currency)} is used.`)
            : limitLine({ limitMinor: limit.monthlyLimitMinor, spentMinor: limit.spentMinor, currency: v.currency, monthLabel: v.monthLabel })}</p>
        </>
      )}
      {limit && limit.spentMinor === null && !editing && <p className="text-[15px]">Your limit is {money(limit.monthlyLimitMinor, v.currency)} a month. We can&apos;t read your spend right now.</p>}
      {!limit && <p className="text-[15px] text-muted-foreground">Choose the most you want to spend on these ads in a month. Ozzy stops your ads when it&apos;s reached, and won&apos;t turn them back on until you&apos;ve set one.</p>}

      {editing ? (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <label htmlFor="limit-input" className="block text-sm font-medium">The most to spend each month</label>
          <div className="flex items-center gap-2">
            <span aria-hidden className="text-lg text-muted-foreground">{currencySymbol(v.currency)}</span>
            <Input id="limit-input" inputMode="numeric" autoComplete="off" value={value} onChange={(e) => setValue(e.target.value.replace(/[^\d]/g, ""))} className="h-12 max-w-40 text-lg tabular-nums" aria-describedby="limit-help" />
          </div>
          <label className="flex min-h-11 items-start gap-3 text-sm">
            <input type="checkbox" checked={restart} onChange={(e) => setRestart(e.target.checked)} className="mt-1 size-5" />
            <span>Start my ads again on the 1st of each month if they stopped at the limit.</span>
          </label>
          <p id="limit-help" className="text-xs text-muted-foreground">We check every few minutes. Facebook reports spend with a delay, so you could go a little over before your ads stop.</p>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" disabled={saving} className="min-h-11">{saving && <Loader2 className="animate-spin" />} Save limit</Button>
            {limit && <Button type="button" variant="ghost" onClick={() => { setEditing(false); setError(null); }} className="min-h-11">Cancel</Button>}
          </div>
        </form>
      ) : (
        <Button variant="outline" onClick={() => setEditing(true)} className="min-h-11">Change limit</Button>
      )}
    </section>
  );
}

function money(minor: number, currency: string): string {
  const major = fromMinorUnits(minor, currency);
  return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: Number.isInteger(major) ? 0 : 2, maximumFractionDigits: 2 }).format(major);
}

function currencySymbol(currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "narrowSymbol" }).formatToParts(0).find((p) => p.type === "currency")?.value ?? currency;
  } catch {
    return currency;
  }
}
