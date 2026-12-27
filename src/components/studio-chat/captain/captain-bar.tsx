"use client";
// Captain's header strip (goal, Meta, approvals, "What Ozzy knows"), the memory drawer and the "While you were away" strip.
// All of it reads GET /api/studio/captain/state; nothing here changes money.
import { AlertTriangle, BookOpen, CheckCircle2, ChevronRight, Circle, Clock, RefreshCw, ShieldCheck, Target, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import type { CaptainMemoryFact, CaptainStateView } from "@/lib/captain/contracts";
import { openGoogleConnect } from "../google-connect";
import { MetaMark } from "../meta-mark";
import { ago, expiresIn, formatDay, formatMoney, MEMORY_KIND_LABEL, MEMORY_SOURCE_LABEL, PROPOSAL_ACTION_LABEL } from "./format";
import type { CaptainStateResult } from "./use-captain-state";
import "./captain.css";

const pill = "inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-full border border-border bg-[var(--ozzy-surface)] px-3 text-[13px] leading-tight text-foreground hover:border-[var(--ozzy-chip-line-hover)] pointer-coarse:min-h-11";

function MetaStatus({ meta }: { meta: CaptainStateView["meta"] }) {
  if (meta.connected && !meta.needsReconnect) {
    return (
      <span className="inline-flex min-h-9 min-w-0 items-center gap-1.5 px-1 text-[13px] text-muted-foreground max-sm:hidden" title={meta.accountName ?? undefined}>
        <span className="size-4 shrink-0 [&_svg]:size-4" aria-hidden><MetaMark /></span>
        <span className="truncate">Meta connected{meta.accountName ? `: ${meta.accountName}` : ""}</span>
      </span>
    );
  }
  return (
    <a href="/ads/meta" className={`${pill} !border-[var(--studio-gold)]`}>
      <AlertTriangle className="size-3.5 shrink-0 text-[var(--studio-gold)]" aria-hidden />
      {meta.needsReconnect ? "Reconnect Meta" : "Connect Meta"}
    </a>
  );
}

export function CaptainBar({ result, onOpen, onRetry }: { result: CaptainStateResult; onOpen: (section?: "approvals") => void; onRetry: () => void }) {
  if (result.status === "off") return null;
  if (result.status === "loading") {
    return (
      <div className="flex min-h-11 items-center gap-2" aria-busy="true" data-testid="captain-bar-loading">
        <span className="h-9 w-48 max-w-[50%] rounded-full bg-muted" aria-hidden />
        <span className="h-9 w-32 rounded-full bg-muted" aria-hidden />
        <span className="sr-only" role="status">Loading what Ozzy knows…</span>
      </div>
    );
  }
  if (result.status === "error") {
    return (
      <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground" role="alert" data-testid="captain-bar-error">
        <AlertTriangle className="size-4 shrink-0 text-[var(--ozzy-error)]" aria-hidden />
        <span className="min-w-0 flex-1 basis-48">{result.message}</span>
        <button type="button" className="studio-chip studio-chip--ghost" onClick={onRetry}><RefreshCw className="size-3.5" aria-hidden />Try again</button>
      </div>
    );
  }
  const s = result.state;
  const waiting = s.pendingProposals.length;
  return (
    <div className="cpt-bar -mx-4 flex flex-nowrap items-center gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0" data-testid="captain-bar">
      <button type="button" className={`${pill} min-w-0 max-w-[16rem] shrink-0`} onClick={() => onOpen()} aria-label={s.objective ? `Goal: ${s.objective.title}. Open what Ozzy knows` : "No goal yet. Open what Ozzy knows"}>
        <Target className="size-3.5 shrink-0 text-[var(--studio-gold)]" aria-hidden />
        <span className="truncate">{s.objective ? s.objective.title : "No goal yet"}</span>
        {s.objective?.byDate && <span className="cpt-num shrink-0 text-muted-foreground max-sm:hidden">by {formatDay(s.objective.byDate)}</span>}
      </button>
      <MetaStatus meta={s.meta} />
      {waiting > 0 && (
        <button type="button" className={`${pill} !border-[var(--studio-gold)]`} onClick={() => onOpen("approvals")}>
          <ShieldCheck className="size-3.5 shrink-0 text-[var(--studio-gold)]" aria-hidden />
          <span className="cpt-num">{waiting}</span> waiting for your OK
        </button>
      )}
      <button type="button" className={pill} onClick={() => onOpen()}>
        <BookOpen className="size-3.5 shrink-0 text-[var(--studio-gold)]" aria-hidden />
        What Ozzy knows<span className="cpt-num text-muted-foreground">{s.memory.length > 0 ? ` (${s.memory.length})` : ""}</span>
      </button>
      {result.stale && <span className="w-full text-[12.5px] text-muted-foreground" role="status">{result.stale}</span>}
    </div>
  );
}

function Fact({ f, onForget }: { f: CaptainMemoryFact; onForget: (key: string) => Promise<string | null> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <li className="py-3" data-testid="memory-fact">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm leading-6 text-foreground">{f.value}</p>
          <p className="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">
            {MEMORY_KIND_LABEL[f.kind] ?? f.kind}, {MEMORY_SOURCE_LABEL[f.source].toLowerCase()}, <time dateTime={f.at}>{formatDay(f.at)}</time>
          </p>
        </div>
        <button
          type="button"
          className="cpt-ghost-btn !min-h-9 shrink-0 !px-3 !text-[13px] pointer-coarse:!min-h-11"
          disabled={busy}
          aria-label={`Forget: ${f.value}`}
          onClick={async () => {
            setBusy(true);
            setError(null);
            const e = await onForget(f.key);
            setBusy(false);
            if (e) setError(e);
          }}
        >
          {busy ? "Forgetting…" : "Forget"}
        </button>
      </div>
      {error && <p role="alert" className="mt-1 text-[13px] text-[var(--ozzy-error)]">{error}</p>}
    </li>
  );
}

function Section({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-4 border-t border-border px-5 py-4" aria-labelledby={`${id ?? title}-h`}>
      <h3 id={`${id ?? title}-h`} className="mb-2 text-sm font-semibold text-foreground">{title}</h3>
      {children}
    </section>
  );
}

export function KnowsDrawer({ open, onOpenChange, focus, result, sessionId, onForget, onAsk, onRetry }: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  focus?: "approvals";
  result: CaptainStateResult;
  sessionId: string | null;
  onForget: (key: string) => Promise<string | null>;
  onAsk: (prompt: string) => void;
  onRetry: () => void;
}) {
  useEffect(() => {
    if (!open || focus !== "approvals") return;
    const t = setTimeout(() => document.getElementById("captain-approvals")?.scrollIntoView({ block: "start" }), 250);
    return () => clearTimeout(t);
  }, [open, focus]);
  const s = result.status === "ready" ? result.state : null;
  const currency = s?.limits?.currency ?? s?.meta.currency ?? null;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="studio ozzy-workspace w-[min(100vw,28rem)] max-w-none gap-0 overflow-y-auto !bg-background p-0 text-foreground ![backdrop-filter:none] sm:max-w-md">
        <div className="px-5 pt-5 pb-4 pr-12">
          <SheetTitle className="font-display text-xl font-normal">What Ozzy knows</SheetTitle>
          <SheetDescription className="mt-1 text-sm leading-6 text-muted-foreground">Ozzy uses this in every answer. Forget anything that&apos;s wrong and he stops using it.</SheetDescription>
        </div>
        {result.status === "loading" && <p role="status" className="border-t border-border px-5 py-4 text-sm text-muted-foreground">Loading…</p>}
        {result.status === "error" && (
          <div role="alert" className="space-y-3 border-t border-border px-5 py-4 text-sm">
            <p>{result.message}</p>
            <button type="button" className="studio-chip" onClick={onRetry}><RefreshCw className="size-3.5" aria-hidden />Try again</button>
          </div>
        )}
        {s && (
          <>
            <Section title="Goal">
              {s.objective ? (
                <div className="space-y-1 text-sm leading-6">
                  <p className="font-display text-lg leading-snug">{s.objective.title}</p>
                  <dl className="flex flex-wrap gap-x-5 gap-y-1">
                    {s.objective.target !== undefined && <div className="flex gap-1.5"><dt className="text-muted-foreground">Target</dt><dd className="cpt-num font-semibold">{s.objective.target} {s.objective.outcome}</dd></div>}
                    {s.objective.byDate && <div className="flex gap-1.5"><dt className="text-muted-foreground">By</dt><dd className="cpt-num font-semibold">{formatDay(s.objective.byDate)}</dd></div>}
                    {s.objective.monthlyBudgetMinor !== undefined && <div className="flex gap-1.5"><dt className="text-muted-foreground">Budget</dt><dd className="cpt-num font-semibold">{currency ? `${formatMoney(s.objective.monthlyBudgetMinor, currency)} a month` : `${(s.objective.monthlyBudgetMinor / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })} a month, in your ad account's currency`}</dd></div>}
                  </dl>
                </div>
              ) : (
                <div className="space-y-2 text-sm leading-6">
                  <p className="text-muted-foreground">No goal yet. Tell Ozzy what you want, like &ldquo;20 bookings by March&rdquo;.</p>
                  <button type="button" className="studio-chip" onClick={() => { onOpenChange(false); onAsk("Help me set a goal for next month"); }}>Set a goal with Ozzy</button>
                </div>
              )}
            </Section>
            <Section title="Spending limits">
              {s.limits ? (
                <p className="text-sm leading-6">
                  Up to <strong className="cpt-num">{formatMoney(s.limits.dailyMaxMinor, s.limits.currency)}</strong> a day and <strong className="cpt-num">{formatMoney(s.limits.monthlyMaxMinor, s.limits.currency)}</strong> a month across everything Ozzy runs.
                  {s.limits.preapproved.length > 0 && <span className="text-muted-foreground"> You pre-approved: {s.limits.preapproved.map((p) => (p === "pause_underperformer" ? "pausing ads that underperform" : "swapping in fresh ads")).join(" and ")}.</span>}
                </p>
              ) : (
                <p className="text-sm leading-6 text-muted-foreground">No limits yet. Ozzy can report and draft, but nothing spends until you approve limits.</p>
              )}
            </Section>
            <Section id="captain-approvals" title="Waiting for your OK">
              {s.pendingProposals.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing is waiting for you.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {s.pendingProposals.map((p) => {
                    const href = p.sessionId === sessionId ? `#proposal-${p.id}` : `/studio/${encodeURIComponent(p.sessionId)}#proposal-${p.id}`;
                    return (
                      <li key={p.id}>
                        <a href={href} onClick={() => onOpenChange(false)} className="flex min-h-11 items-center gap-3 rounded-lg py-2 text-sm hover:text-[var(--studio-gold)]">
                          <ShieldCheck className="size-4 shrink-0 text-[var(--studio-gold)]" aria-hidden />
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium text-foreground">{p.title}</span>
                            {/* eslint-disable-next-line react-hooks/purity -- "3 h ago" label: the current time at render is what it shows */}
                            <span className="cpt-num block text-[12.5px] text-muted-foreground">{PROPOSAL_ACTION_LABEL[p.action]}, {expiresIn(p.expiresAt, Date.now()).text.toLowerCase()}</span>
                          </span>
                          {/* ui-design: keep arrow-link — same row affordance as the Studio rail and starter lists */}
                          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                        </a>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Section>
            <Section title="Meta">
              <p className="text-sm leading-6">
                {s.meta.connected ? <>Connected{s.meta.accountName ? <> to <strong>{s.meta.accountName}</strong></> : null}{s.meta.currency ? `, reporting in ${s.meta.currency}` : ""}.</> : "Not connected. Ozzy can't read your Meta results yet."}
                {(s.meta.needsReconnect || !s.meta.connected) && <> <a href="/ads/meta" className="cpt-link font-medium">{s.meta.needsReconnect ? "Reconnect Meta" : "Connect Meta"}</a></>}
              </p>
            </Section>
            <Section title="Google Ads">
              <div className="text-sm leading-6">
                <p>Ozzy makes your Google campaigns in one Google Ads account.</p>
                <button type="button" aria-haspopup="dialog" onClick={() => { onOpenChange(false); openGoogleConnect(); }} className="cpt-link inline-flex min-h-11 items-center font-medium sm:min-h-6">See or change it</button>
              </div>
            </Section>
            <Section title={`Facts${s.memory.length ? ` (${s.memory.length})` : ""}`}>
              {s.memory.length === 0 ? (
                <p className="text-sm leading-6 text-muted-foreground">Nothing saved yet. Tell Ozzy things like &ldquo;we don&apos;t work weekends&rdquo; or &ldquo;a booking is worth about $400 to us&rdquo; and he&apos;ll remember.</p>
              ) : (
                <ul className="-my-3 divide-y divide-border">{s.memory.map((f) => <Fact key={f.key} f={f} onForget={onForget} />)}</ul>
              )}
            </Section>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

const OUTCOME: Record<string, { word: string; cls: string; icon: typeof Circle }> = {
  done: { word: "Done", cls: "cpt-tone-good", icon: CheckCircle2 },
  ok: { word: "Done", cls: "cpt-tone-good", icon: CheckCircle2 },
  failed: { word: "Failed", cls: "cpt-tone-bad", icon: AlertTriangle },
  waiting: { word: "Needs you", cls: "cpt-tone-wait", icon: Clock },
  pending: { word: "Needs you", cls: "cpt-tone-wait", icon: Clock },
};

/** "While you were away": what Ozzy did since the owner was last here. Dismissed per away window. */
export function AwayStrip({ away }: { away: CaptainStateView["away"] }) {
  const key = `captain-away:${away.since ?? "none"}`;
  const [hidden, setHidden] = useState(true);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let seen = false;
    try {
      seen = sessionStorage.getItem(key) === "1";
    } catch {
      /* private mode */
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- sessionStorage is only readable after hydration
    setHidden(seen);
  }, [key]);
  if (hidden || away.items.length === 0) return null;
  // eslint-disable-next-line react-hooks/purity -- "3 h ago" labels: the current time at render is what they show
  const now = Date.now();
  const shown = all ? away.items : away.items.slice(0, 3);
  return (
    <section className="cpt-away px-3 py-3 sm:px-4" aria-labelledby="captain-away-h" data-testid="captain-away">
      <div className="flex items-start justify-between gap-3">
        <h2 id="captain-away-h" className="text-sm font-semibold text-foreground">
          While you were away{away.since && <span className="font-normal text-muted-foreground"> (since {ago(away.since, now)})</span>}
        </h2>
        <button type="button" className="studio-icon-btn -mt-1 -mr-1 shrink-0" aria-label="Dismiss while you were away" onClick={() => {
          try { sessionStorage.setItem(key, "1"); } catch { /* ignore */ }
          setHidden(true);
        }}>
          <X className="size-4" />
        </button>
      </div>
      <ul className="mt-2 space-y-2">
        {shown.map((it, i) => {
          const o = OUTCOME[it.outcome.toLowerCase()];
          const Icon = o?.icon ?? Circle;
          return (
            <li key={`${it.at}-${i}`} className="grid grid-cols-[1rem_minmax(0,1fr)] gap-2 text-sm leading-6">
              <Icon className={`mt-1 size-4 ${o?.cls ?? "text-muted-foreground"}`} aria-hidden />
              <span className="min-w-0">
                <span className="text-foreground">{it.summary}</span>
                <span className="block text-[12.5px] leading-5 text-muted-foreground">
                  <span className={o ? `${o.cls} font-medium` : ""}>{o?.word ?? it.outcome}</span>, {it.role}, <time dateTime={it.at}>{ago(it.at, now)}</time>
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      {away.items.length > 3 && (
        <button type="button" className="cpt-link mt-2 inline-flex min-h-9 items-center text-sm" onClick={() => setAll((a) => !a)} aria-expanded={all}>
          {all ? "Show less" : `Show all ${away.items.length}`}
        </button>
      )}
    </section>
  );
}
