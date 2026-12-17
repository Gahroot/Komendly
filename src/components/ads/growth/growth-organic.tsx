"use client";
/* ui-design: keep eyebrow — DESIGN.md Studio Geist Mono kickers (KICKER) used by every other /ads/growth section */
// Owner view of Ozzy's own-account organic posting (Facebook Page + Instagram): availability notice, connection + exact missing Meta
// permissions, content calendar (approve / edit / skip), policy (human only), pause, and what is not built yet. Fetches its own data
// (GET /api/ads/growth/organic) so the rest of the desk is untouched.
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, Loader2, Pause, Pencil, Play, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { OrganicItemView, OrganicView } from "@/lib/growth/organic/customer-server";
import { teamFetch } from "@/components/ads/team/team-app";
import { when } from "@/components/ads/team/team-bits";
import { KICKER } from "./growth-items";

type View = OrganicView & { pageChoices?: Array<{ id: string; name: string; instagram: string | null }> };
const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
const STATUS: Record<string, string> = { approval_pending: "Needs your OK", draft: "Draft", scheduled: "Scheduled", published: "Posted", failed: "Failed", partial: "Partly posted", skipped: "Skipped" };
const CH: Record<string, string> = { facebook: "Facebook", instagram: "Instagram" };

export function OrganicPanel({ queryParam }: { queryParam?: string | null }) {
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async (pages = false) => {
    const r = await teamFetch<View>(`/api/ads/growth/organic${pages ? "?pages=1" : ""}`);
    if (r.ok) setView(r.data);
  }, []);
  // Initial fetch (the setState happens after the await, not synchronously in the effect).
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(queryParam === "choose_page"); }, [load, queryParam]);
  useEffect(() => {
    if (!queryParam) return;
    if (queryParam === "connected") toast.success("Facebook/Instagram connected. Check the permissions below.");
    else if (queryParam !== "choose_page" && queryParam !== "cancelled") toast.error(`Couldn't connect (${decodeURIComponent(queryParam)}).`);
  }, [queryParam]);

  const call = async (url: string, method: string, body: Record<string, unknown>, ok: string) => {
    setBusy(String(body.action));
    const r = await teamFetch<View>(url, { method, body: JSON.stringify(body) });
    if (r.ok) { setView(r.data); toast.success(ok); } else toast.error(r.error);
    setBusy(null);
    return r.ok;
  };
  if (!view) return <section aria-label="Facebook and Instagram posts" className="rounded-2xl border border-border p-6 text-sm text-muted-foreground"><Loader2 className="mr-2 inline size-4 animate-spin" />Loading posts…</section>;
  const patch = (b: Record<string, unknown>, ok: string) => call("/api/ads/growth/organic", "PATCH", b, ok);
  const c = view.connection;
  const missingAny = c?.permissions.filter((p) => !p.ok && ((p.group.startsWith("facebook") && view.policy.channels.includes("facebook")) || (p.group.startsWith("instagram") && view.policy.channels.includes("instagram")))) ?? [];

  return (
    <section aria-labelledby="organic" className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="organic" className="font-display text-2xl">Posts to your Facebook Page and Instagram</h2>
        <Button size="sm" variant={view.policy.paused ? "default" : "outline"} disabled={busy !== null || (view.policy.paused && !view.canDecide)} onClick={() => patch({ action: view.policy.paused ? "resume" : "pause" }, view.policy.paused ? "Posting resumed." : "Posting paused. Nothing will be posted.")}>
          {view.policy.paused ? <Play className="size-4" /> : <Pause className="size-4" />}{view.policy.paused ? "Resume posting" : "Pause posting"}
        </Button>
      </div>

      <p role="note" className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
        <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-amber-300" /><span>{view.notice}</span>
      </p>
      {!view.live && <p role="status" className="text-sm text-muted-foreground"><span className="font-medium text-foreground">Practice mode.</span> Ozzy plans and logs what it would do, and posts nothing yet.</p>}
      {!view.paidPlan && <p className="text-sm text-muted-foreground">Organic posting is part of a paid plan.</p>}

      <div className="rounded-2xl border border-border bg-card p-4 text-card-foreground">
        <p className={KICKER}>Connection</p>
        {!c && <p className="mt-2 text-sm">Not connected. {view.policy.channels.length === 0 ? "Choose where Ozzy may post below, then connect." : "Connect to let Ozzy post to the channels you chose."}</p>}
        {c?.state === "choose_page" && (
          <div className="mt-2 space-y-2 text-sm">
            <p>Choose the Page Ozzy posts to:</p>
            {(view.pageChoices ?? []).length === 0 && <Button size="sm" variant="outline" onClick={() => void load(true)}>Load my Pages</Button>}
            {(view.pageChoices ?? []).map((p) => <Button key={p.id} size="sm" variant="outline" className="mr-2" disabled={busy !== null} onClick={() => patch({ action: "choose_page", pageId: p.id }, "Page connected.")}>{p.name}{p.instagram ? ` · @${p.instagram}` : " · no Instagram linked"}</Button>)}
          </div>
        )}
        {c && c.state !== "choose_page" && (
          <div className="mt-2 space-y-2 text-sm">
            <p><span className="font-medium">{c.pageName}</span>{c.igUsername ? <> · Instagram @{c.igUsername}</> : <span className="text-muted-foreground"> · no Instagram professional account linked to this Page</span>}</p>
            {c.state === "needs_reconnect" && <p className="text-amber-300">Needs reconnecting: {c.reason ?? "Meta rejected the saved access."} Posts are on hold; nothing is lost.</p>}
            <ul className="space-y-1">
              {c.permissions.map((p) => (
                <li key={p.group} className="flex flex-wrap items-baseline gap-x-2">
                  <span aria-hidden>{p.ok ? "✓" : "✗"}</span><span>{p.label}</span>
                  {!p.ok && <span className="font-mono text-xs text-muted-foreground">{p.missing.length ? `missing: ${p.missing.join(", ")}` : "needs a linked Instagram professional account"}</span>}
                </li>
              ))}
            </ul>
            {missingAny.length > 0 && <p className="text-muted-foreground">Until Meta approves these permissions for Komendly, only people with a role on Komendly&apos;s Meta app get them. Nothing is posted to a channel that lacks its permissions.</p>}
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {view.metaConfigured && view.canDecide && <Button size="sm" asChild disabled={view.policy.channels.length === 0}><a href="/api/ads/growth/organic/connect" onClick={(event) => {
            const id = new URLSearchParams(window.location.search).get("workspace");
            if (id !== null) event.currentTarget.href = `/api/ads/growth/organic/connect?workspace=${encodeURIComponent(id)}`;
          }}>{c ? "Reconnect" : "Connect Facebook / Instagram"}</a></Button>}
          {!view.metaConfigured && <span className="text-sm text-muted-foreground">Meta isn&apos;t configured on this server yet.</span>}
          {c && view.canDecide && <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => patch({ action: "disconnect" }, "Disconnected. Queued posts were skipped.")}>Disconnect</Button>}
        </div>
        {view.policy.channels.length > 0 && <p className="mt-2 font-mono text-[11px] text-muted-foreground">Asks Meta only for: {view.scopesWeWouldRequest.join(", ")}</p>}
      </div>

      <div className="space-y-3">
        <p className={KICKER}>Calendar</p>
        {view.planNote && <p className="text-sm text-muted-foreground">{view.planNote}</p>}
        {view.upcoming.length === 0 ? <p className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground">Nothing planned. Ozzy only plans a post when it has a real fact or a proven ad to build it from; it won&apos;t fill the calendar.</p>
          : view.upcoming.map((it) => <ItemCard key={it.id} item={it} canDecide={view.canDecide} call={call} busy={busy} />)}
        {view.recent.length > 0 && (
          <details><summary className="min-h-10 cursor-pointer text-sm text-muted-foreground">Recent ({view.recent.length})</summary>
            <ul className="mt-2 space-y-2">{view.recent.map((it) => (
              <li key={it.id} className="rounded-xl border border-border px-3 py-2 text-sm">
                <span className="font-mono text-[10px] uppercase text-muted-foreground">{STATUS[it.status] ?? it.status} · {it.channels.map((x) => CH[x] ?? x).join(" + ")} · {when(it.scheduledFor)}</span>
                <p className="mt-1 line-clamp-2 break-words">{Object.values(it.captions)[0]}</p>
                {it.error && <p className="mt-1 text-xs text-amber-300">{it.error}</p>}
              </li>))}</ul></details>
        )}
      </div>

      {view.results.length > 0 && (
        <div className="space-y-1 text-sm"><p className={KICKER}>Measured results</p>
          {view.results.map((r, i) => <p key={i} className="text-muted-foreground">{CH[r.channel] ?? r.channel}: {r.unavailable ? "results not available from Meta for this post" : `${r.reach ?? "?"} reached, ${r.engagements ?? "?"} reactions/clicks`}</p>)}</div>
      )}

      <PolicyForm view={view} call={call} busy={busy} />

      <details className="text-sm"><summary className="min-h-10 cursor-pointer text-muted-foreground">What Ozzy can&apos;t post yet</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">{view.unsupported.map((u) => <li key={u}>{u}</li>)}</ul></details>
    </section>
  );
}

function ItemCard({ item, canDecide, call, busy }: { item: OrganicItemView; canDecide: boolean; call: (u: string, m: string, b: Record<string, unknown>, ok: string) => Promise<boolean>; busy: string | null }) {
  const [editing, setEditing] = useState(false);
  const [caps, setCaps] = useState(item.captions);
  const url = `/api/ads/growth/organic/items/${item.id}`;
  return (
    <article className="space-y-2 rounded-2xl border border-border bg-card p-4 text-card-foreground">
      <p className="flex flex-wrap items-center gap-2 font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
        <span className="rounded-full border border-border px-2 py-0.5">{STATUS[item.status] ?? item.status}</span>{item.channels.map((x) => CH[x] ?? x).join(" + ")} · {item.format}<span className="ml-auto">{when(item.scheduledFor)}</span>
      </p>
      {editing ? item.channels.map((ch) => (
        <div key={ch} className="space-y-1"><Label htmlFor={`${item.id}-${ch}`}>{CH[ch]} caption</Label><Textarea id={`${item.id}-${ch}`} rows={4} value={caps[ch] ?? ""} onChange={(e) => setCaps({ ...caps, [ch]: e.target.value })} /></div>
      )) : item.channels.map((ch) => <p key={ch} className="whitespace-pre-wrap break-words text-sm"><span className="mr-1 font-medium">{CH[ch]}:</span>{item.captions[ch]}</p>)}
      <p className="text-xs text-muted-foreground">Why: {item.rationale}</p>
      {item.error && <p className="text-xs text-amber-300">{item.error}</p>}
      <div className="flex flex-wrap gap-2">
        {editing ? (<>
          <Button size="sm" disabled={busy !== null} onClick={async () => { if (await call(url, "POST", { action: "edit", captions: caps }, "Saved. It needs your OK again.")) setEditing(false); }}><Check className="size-4" />Save</Button>
          <Button size="sm" variant="outline" onClick={() => { setCaps(item.captions); setEditing(false); }}>Cancel</Button>
        </>) : (<>
          {item.status === "approval_pending" && canDecide && <Button size="sm" disabled={busy !== null} onClick={() => call(url, "POST", { action: "approve" }, "Approved. It posts at the scheduled time.")}><Check className="size-4" />Approve</Button>}
          {item.editable && canDecide && <Button size="sm" variant="outline" onClick={() => setEditing(true)}><Pencil className="size-4" />Edit</Button>}
          {item.editable && <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => call(url, "POST", { action: "skip" }, "Skipped.")}><X className="size-4" />Skip</Button>}
        </>)}
      </div>
    </article>
  );
}

function PolicyForm({ view, call, busy }: { view: View; call: (u: string, m: string, b: Record<string, unknown>, ok: string) => Promise<boolean>; busy: string | null }) {
  const p = view.policy;
  const [channels, setChannels] = useState<string[]>(p.channels);
  const [perWeek, setPerWeek] = useState(String(p.postsPerWeek));
  const [topics, setTopics] = useState(p.prohibitedTopics.join("\n"));
  const [rules, setRules] = useState(p.brandRules.join("\n"));
  const [auto, setAuto] = useState(p.review === "auto_within_policy");
  const [agreed, setAgreed] = useState(p.autoAgreed);
  const [tz, setTz] = useState(p.timezone);
  const [hour, setHour] = useState(String(p.postHour));
  if (!view.canDecide) return <p className="text-sm text-muted-foreground">Content settings can only be changed by you, signed in on komendly.com.</p>;
  const toggle = (c: string) => setChannels((x) => (x.includes(c) ? x.filter((y) => y !== c) : [...x, c]));
  return (
    <form className="space-y-3 rounded-2xl border border-border bg-card p-4 text-card-foreground" onSubmit={(e) => { e.preventDefault(); void call("/api/ads/growth/organic", "PATCH", { action: "policy", channels, postsPerWeek: Number(perWeek), prohibitedTopics: lines(topics), brandRules: lines(rules), review: auto ? "auto_within_policy" : "approve_each", agreed: auto ? agreed : undefined, timezone: tz, postHour: Number(hour) }, "Content settings saved."); }}>
      <p className={KICKER}>Content settings</p>
      <fieldset className="flex flex-wrap gap-4 text-sm"><legend className="sr-only">Channels</legend>
        {["facebook", "instagram"].map((c) => <label key={c} className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={channels.includes(c)} onChange={() => toggle(c)} />{CH[c]}</label>)}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1"><Label htmlFor="o-pw">Most posts per week</Label><Input id="o-pw" type="number" min={0} max={7} value={perWeek} onChange={(e) => setPerWeek(e.target.value)} /><p className="text-xs text-muted-foreground">A ceiling: Ozzy posts less when it has nothing real to say.</p></div>
        <div className="space-y-1"><Label htmlFor="o-tz">Time zone</Label><Input id="o-tz" value={tz} onChange={(e) => setTz(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor="o-h">Post hour (6–21)</Label><Input id="o-h" type="number" min={6} max={21} value={hour} onChange={(e) => setHour(e.target.value)} /></div>
      </div>
      <div className="space-y-1"><Label htmlFor="o-t">Topics Ozzy must never post about (one per line)</Label><Textarea id="o-t" rows={2} value={topics} onChange={(e) => setTopics(e.target.value)} /></div>
      <div className="space-y-1"><Label htmlFor="o-r">Brand rules (one per line)</Label><Textarea id="o-r" rows={2} value={rules} onChange={(e) => setRules(e.target.value)} /></div>
      <label className="flex min-h-10 items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={auto} onChange={(e) => setAuto(e.target.checked)} /><span>Post without asking me when a post passes the checks. <span className="text-muted-foreground">Off: every post waits for your OK.</span></span></label>
      {auto && <label className="flex min-h-10 items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span>I agree Ozzy may publish to my Page/Instagram without my look, only using facts from my business details. I can pause any time.</span></label>}
      <Button type="submit" disabled={busy !== null || (auto && !agreed)}>{busy === "policy" ? <Loader2 className="size-4 animate-spin" /> : null}Save settings</Button>
    </form>
  );
}
