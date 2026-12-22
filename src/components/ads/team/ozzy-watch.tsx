"use client";

// /ads/team for a mandate Ozzy created without a lead campaign (a "turn these ads back on" approval or a sales launch):
// which campaigns the team watches, the limits the owner approved, what it measured, the exact approved text, and one
// owner-only stop. The stop uses the existing owner-only, signed-in-only revoke route (/api/ads/team/authorize/delegations,
// refused for API keys): the team pauses each campaign on Meta first (unless the owner chose to keep it running), then lets go.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney, type LabeledNumber } from "@/lib/ads/team/contracts";
import type { TeamFeedItem } from "@/lib/ads/team/rules";
import { watchHeadline, type OzzyWatchView, type WatchCampaignView } from "@/lib/ads/team/watch";
import { CertaintyTag, OzzyImg } from "./team-bits";
import { LocalTime } from "./local-time";
import { teamFetch } from "./team-app";

const DELEGATIONS_URL = "/api/ads/team/authorize/delegations";
const STATE_LABEL: Record<string, string> = {
  pending: "Starting", running: "Watching", capped: "Paused: monthly limit", held: "Paused by the team", owner_paused: "You paused it in Ads Manager",
  blocked: "Needs attention", released: "Handed back", gone: "No longer in Meta",
};

function stateLabel(c: WatchCampaignView): string {
  if (c.status === "revoking") return c.keepRunningOnCancel ? "Stopping: the team lets go and leaves it running, as you chose" : "Stopping: the team pauses it on Meta first, then lets go";
  return STATE_LABEL[c.state] ?? c.state;
}

function Money({ n, currency }: { n: LabeledNumber; currency: string }) {
  return <span className="tabular-nums">{n.value != null ? formatMoney(n.value, currency) : "Unknown"}</span>;
}

/** The panel itself (Ad Department page and the Growth Autopilot dashboard both use it). */
export function OzzyWatchPanel({ watch, isOwner, headline = true }: { watch: OzzyWatchView; isOwner: boolean; headline?: boolean }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const cur = watch.currency;
  const money = (x: number) => formatMoney(x, cur);
  const active = watch.campaigns.filter((c) => c.status === "active");
  const keepsRunning = active.filter((c) => c.keepRunningOnCancel);

  const stop = async () => {
    setBusy(true); setError(null);
    const failed: string[] = [];
    for (const c of active) {
      const r = await teamFetch(DELEGATIONS_URL, { method: "PATCH", body: JSON.stringify({ id: c.id, action: "revoke" }) });
      if (!r.ok) failed.push(`"${c.name}": ${r.error}`);
    }
    setBusy(false); setConfirming(false);
    if (failed.length) setError(`Not stopped: ${failed.join(" ")}`);
    else setDone(`Done. Ozzy's team stops watching ${active.length === 1 ? "this campaign" : "these campaigns"}${keepsRunning.length === active.length ? "" : ` and pauses ${active.length === 1 ? "it" : "them"} on Meta first`} at its next check (within about 15 minutes). To stop spend this minute, also pause ${active.length === 1 ? "it" : "them"} in Meta Ads Manager.`);
    router.refresh();
  };

  return (
    <Card className="gap-4" aria-labelledby="ozzy-watch-h">
      <CardHeader>
        <p className="font-mono text-xs uppercase tracking-widest text-[var(--studio-gold)]">Ozzy&apos;s team</p>
        <CardTitle id="ozzy-watch-h" className="text-xl">What Ozzy&apos;s team is watching</CardTitle>
        {headline && <CardDescription role="status">{watchHeadline(watch)}{watch.stateReason && watch.mandateStatus === "active" && watch.mandateState !== "live" ? ` ${watch.stateReason}` : ""}</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        {watch.campaigns.length > 0 && (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {watch.campaigns.map((c) => (
              <li key={c.id} className="space-y-2 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <p className="min-w-0 break-words font-semibold">{c.name}</p>
                  <p className="text-xs text-muted-foreground">{stateLabel(c)}</p>
                </div>
                <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-3">
                  <div><dt className="text-xs text-muted-foreground">Hard daily maximum</dt><dd className="tabular-nums">{c.dailyMaxMinor != null ? money(c.dailyMaxMinor) : "No maximum on record"}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">Daily budget on Meta (at most)</dt><dd className="tabular-nums">{money(c.metaBudgetMinor)}</dd></div>
                  <div>
                    <dt className="flex items-center gap-2 text-xs text-muted-foreground">Spent this month <CertaintyTag c={c.monthSpend.certainty} /></dt>
                    <dd><Money n={c.monthSpend} currency={cur} /> <span className="text-xs text-muted-foreground">{c.monthSpend.note}</span></dd>
                  </div>
                </dl>
                {c.stateReason && c.status === "active" && <p className="text-xs text-muted-foreground">{c.stateReason}</p>}
                <p className="text-xs text-muted-foreground">Campaign #{c.metaCampaignId} · handed over <LocalTime iso={c.consentedAt} />{c.lastCheckedAt && <> · last checked <LocalTime iso={c.lastCheckedAt} /></>}</p>
              </li>
            ))}
          </ul>
        )}

        <dl className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-border p-3"><dt className="text-xs text-muted-foreground">Monthly limit (all watched campaigns)</dt><dd className="text-lg font-semibold tabular-nums">{money(watch.monthlyLimitMinor)}</dd></div>
          <div className="rounded-xl border border-border p-3">
            <dt className="flex items-center justify-between gap-2 text-xs text-muted-foreground">Spent this month <CertaintyTag c={watch.monthSpend.certainty} /></dt>
            <dd className="text-lg font-semibold"><Money n={watch.monthSpend} currency={cur} /></dd>
            {watch.monthSpend.note && <dd className="text-xs text-muted-foreground">{watch.monthSpend.note}</dd>}
          </div>
          <div className="rounded-xl border border-border p-3">
            <dt className="flex items-center justify-between gap-2 text-xs text-muted-foreground">Spent today <CertaintyTag c={watch.todaySpend.certainty} /></dt>
            <dd className="text-lg font-semibold"><Money n={watch.todaySpend} currency={cur} /></dd>
            {watch.todaySpend.note && <dd className="text-xs text-muted-foreground">{watch.todaySpend.note}</dd>}
          </div>
        </dl>

        <div className="space-y-1 rounded-xl border border-[var(--studio-gold)]/40 bg-[var(--studio-gold)]/5 p-4">
          <p className="text-xs text-muted-foreground">What you approved in chat with Ozzy, <LocalTime iso={watch.approvedAt} /> (terms {watch.termsVersion})</p>
          <blockquote className="whitespace-pre-line break-words leading-relaxed">{watch.approvedText}</blockquote>
        </div>

        {done && <p role="status" className="rounded-xl border border-border bg-muted/40 p-3">{done}</p>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {active.length > 0 && (isOwner ? (
          confirming ? (
            <div role="group" aria-label="Confirm stop" className="space-y-3 rounded-xl border border-destructive/50 p-4">
              <p>
                Ozzy&apos;s team will stop watching {active.map((c) => `"${c.name}"`).join(", ")}.{" "}
                {keepsRunning.length === active.length
                  ? "You chose to keep these running, so they stay on in Meta with no daily maximum from Ozzy."
                  : `It pauses ${active.length === 1 ? "it" : "them"} on Meta first${keepsRunning.length ? ` (except ${keepsRunning.map((c) => `"${c.name}"`).join(", ")}, which you chose to keep running)` : ""}, at its next check (within about 15 minutes), then lets go.`}
                {" "}Nothing else changes and nothing is charged.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="destructive" disabled={busy} onClick={() => void stop()}>{busy ? <Loader2 className="animate-spin" /> : <Square />} Yes, stop and pause</Button>
                <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
              </div>
            </div>
          ) : (
            <Button variant="outline" className="w-full sm:w-auto" onClick={() => { setConfirming(true); setDone(null); }}><Square /> Stop watching and pause {active.length === 1 ? "this campaign" : "these campaigns"}</Button>
          )
        ) : <p className="text-muted-foreground">Only the account owner can stop this.</p>)}
      </CardContent>
    </Card>
  );
}

/** Whole /ads/team body for an Ad Department owner whose only team is the one Ozzy set up in chat. */
export function OzzyWatchPage({ watch, isOwner, feed }: { watch: OzzyWatchView; isOwner: boolean; feed: TeamFeedItem[] }) {
  return (
    <div className="space-y-6">
      <section className="flex items-center gap-4">
        <OzzyImg src="/brand/ozzy-classic-happy.png" size={72} />
        <div className="min-w-0 space-y-1">
          <h1 className="font-display text-2xl font-medium tracking-[-0.02em] sm:text-3xl">Your campaigns with Ozzy&apos;s team</h1>
          <p className="text-sm text-muted-foreground">You approved this in chat with Ozzy. It only touches the campaigns listed here, never raises a budget, and pauses a campaign when a day&apos;s measured spend reaches its maximum.</p>
        </div>
      </section>
      <OzzyWatchPanel watch={watch} isOwner={isOwner} />
      <section className="space-y-3">
        <h2 className="text-xl font-semibold">What the team did</h2>
        <Card className="py-2">
          <CardContent className="px-4">
            {feed.length === 0 ? <p className="py-4 text-sm text-muted-foreground">Nothing yet. Every step the team takes shows up here, newest first.</p> : (
              <ol className="divide-y divide-border">
                {feed.map((f) => (
                  <li key={f.id} className="py-3 text-sm">
                    <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground"><span className="font-medium text-foreground">{f.roleLabel}</span><LocalTime iso={f.at} />{f.outcome !== "done" && <span className="text-[var(--warning)]">{f.outcome === "failed" ? "didn't work" : "skipped"}</span>}</p>
                    <p className="break-words">{f.summary}</p>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
