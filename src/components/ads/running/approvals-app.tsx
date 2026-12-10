"use client";

import { useState } from "react";
import { CheckCheck, Clock, Loader2, Megaphone, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { primaryActionClass } from "@/components/ui/action-styles";
import { cn } from "@/lib/utils";
import type { ApprovalRow, ApprovalsView, PausedRow } from "@/lib/ads/running/approvals-server";
import { timeAgo } from "@/lib/ads/running/time";
import { api } from "./api";
import { useRunningShell } from "./running-shell";

/**
 * "Needs your OK": things Ozzy wants to change and has not changed yet. One card each: the ad's picture, one sentence of why, the
 * numbers, a loud "OK, do it" and a quiet "Not now". Ignoring a card does nothing: the ad keeps running.
 */
export function ApprovalsApp({ initial, nowIso }: { initial: ApprovalsView; nowIso: string }) {
  const [rows, setRows] = useState<ApprovalRow[]>(initial.rows);
  const [paused, setPaused] = useState<PausedRow[]>(initial.paused);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const { toast, adjustCounts } = useRunningShell();
  const now = new Date(nowIso);

  const decide = async (row: ApprovalRow, decision: "approved" | "declined") => {
    setBusy(`${decision}:${row.id}`);
    setErrors((e) => { const next = { ...e }; delete next[row.id]; return next; });
    const r = await api<{ ok: boolean }>(`/api/ads/running/approvals/${row.id}`, { method: "POST", body: JSON.stringify({ decision }) });
    setBusy(null);
    if (!r.ok) { setErrors((e) => ({ ...e, [row.id]: r.error })); return; }
    setRows((rs) => rs.filter((x) => x.id !== row.id));
    adjustCounts({ approvals: -1 });
    const name = row.title.replace(/^Pause “/, "").replace(/”\?$/, "");
    if (decision === "declined") { toast({ message: "Okay, we'll leave it running." }); return; }
    setPaused((p) => [{ id: row.id, title: name, thumb: row.thumb, thumbIsVideo: row.thumbIsVideo, pausedAt: new Date().toISOString() }, ...p]);
    toast({
      message: `Paused “${name}”. Facebook can take a few minutes to stop it.`,
      undo: initial.canUndo ? () => turnBackOn(row.id, name) : undefined,
    });
  };

  /** Takes an OK back (the toast's Undo, or "Turn back on" in the list below). */
  const turnBackOn = async (id: string, name: string) => {
    const u = await api<{ ok: boolean }>(`/api/ads/running/approvals/${id}/undo`, { method: "POST" });
    if (!u.ok) return { ok: false as const, error: u.error };
    setPaused((p) => p.filter((x) => x.id !== id));
    return { ok: true as const, text: `“${name}” is back on. Facebook may check it again first.` };
  };
  const turnOnFromList = async (p: PausedRow) => {
    setBusy(`undo:${p.id}`);
    const r = await turnBackOn(p.id, p.title);
    setBusy(null);
    toast({ message: r.ok ? r.text : r.error }, r.ok ? "info" : "error");
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
      <header className="space-y-2">
        <h1 className="font-display text-balance text-3xl font-medium tracking-[-0.02em] sm:text-4xl">Needs your OK</h1>
        <p className="text-pretty text-lg text-muted-foreground">
          {rows.length ? "Ozzy asks before it changes anything. Nothing happens unless you tap OK." : "Ozzy asks here before it changes anything."}
        </p>
      </header>

      {rows.length === 0 ? (
        <EmptyState icon={CheckCheck} title="Nothing needs your OK." description="If Ozzy thinks an ad should be paused, it asks you here first. Your ads keep running until you say so."
          action={{ label: "See what Ozzy did", href: "/ads/running/activity" }} />
      ) : (
        <ul className="space-y-4">
          {rows.map((r) => (
            <li key={r.id} className="space-y-4 rounded-2xl border border-border bg-card/50 p-4 sm:p-5">
              <div className="flex gap-4">
                <div className="size-24 shrink-0 overflow-hidden rounded-xl border border-border bg-muted sm:size-28">
                  {r.thumb
                    // eslint-disable-next-line @next/next/no-img-element -- the signed-in asset route; next/image would need a loader for it
                    ? <img src={r.thumb} alt="" className="size-full object-cover" />
                    : <span aria-hidden className="flex size-full items-center justify-center text-muted-foreground"><Megaphone className="size-6" /></span>}
                </div>
                <div className="min-w-0 flex-1 space-y-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/15 px-2.5 py-0.5 text-xs font-medium text-amber-600 dark:text-amber-300">
                    <Clock aria-hidden className="size-3" /> Waiting for you
                  </span>
                  <h2 className="break-words font-display text-xl font-medium leading-snug">{r.title}</h2>
                  <p suppressHydrationWarning className="text-xs text-muted-foreground">Asked {timeAgo(r.createdAt, now)}</p>
                </div>
              </div>
              <p className="text-[15px] leading-relaxed">{r.reason}</p>
              <dl className="grid grid-cols-3 gap-2">
                {r.numbers.map((n) => (
                  <div key={n.label} className="rounded-xl border border-border bg-background/60 px-3 py-2">
                    <dd className="font-display text-xl tabular-nums">{n.value}</dd>
                    <dt className="text-xs text-muted-foreground">{n.label}</dt>
                  </div>
                ))}
              </dl>
              {errors[r.id] && <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">{errors[r.id]}</p>}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <button type="button" disabled={busy !== null} onClick={() => void decide(r, "approved")} className={cn(primaryActionClass, "w-full sm:w-auto sm:min-w-44 disabled:opacity-60")}>
                  {busy === `approved:${r.id}` && <Loader2 aria-hidden className="size-4 animate-spin" />} OK, do it
                </button>
                <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => void decide(r, "declined")} className="min-h-11 text-muted-foreground">
                  {busy === `declined:${r.id}` && <Loader2 aria-hidden className="animate-spin" />} Not now
                </Button>
              </div>
              <p className="text-sm text-muted-foreground">{r.defaultNote} {r.whatHappens}</p>
            </li>
          ))}
        </ul>
      )}

      {paused.length > 0 && (
        <section aria-labelledby="paused-h" className="space-y-2 pt-2">
          <h2 id="paused-h" className="rounded-lg bg-muted/60 px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Paused by you</h2>
          <ul className="space-y-2">
            {paused.map((p) => (
              <li key={p.id} className="flex items-center gap-3 rounded-2xl border border-border bg-card/50 p-3">
                <div className="size-14 shrink-0 overflow-hidden rounded-lg border border-border bg-muted">
                  {p.thumb
                    // eslint-disable-next-line @next/next/no-img-element -- the signed-in asset route
                    ? <img src={p.thumb} alt="" className="size-full object-cover" />
                    : <span aria-hidden className="flex size-full items-center justify-center text-muted-foreground"><Megaphone className="size-5" /></span>}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="break-words font-medium leading-snug">{p.title}</p>
                  <p suppressHydrationWarning className="text-xs text-muted-foreground">Paused {timeAgo(p.pausedAt, now)}</p>
                </div>
                {initial.canUndo && (
                  <Button variant="outline" disabled={busy !== null} onClick={() => void turnOnFromList(p)} className="min-h-11 shrink-0">
                    {busy === `undo:${p.id}` ? <Loader2 className="animate-spin" /> : <Undo2 />} Turn back on
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {!initial.canUndo && <p className="text-sm text-muted-foreground">To turn one back on, use Ads Manager.</p>}
        </section>
      )}
    </div>
  );
}
