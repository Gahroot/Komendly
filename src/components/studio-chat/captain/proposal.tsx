"use client";
// A proposal: something that would change what the owner's money does. Nothing happens until the owner approves here.
// The card always re-reads the live status from the server; it never shows "done" on its own say-so.
import { AlertTriangle, Ban, Check, ChevronDown, Clock, Loader2, RotateCw, ShieldCheck, X, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { CaptainBlock, CaptainProposalView, ProposalDecisionResult, ProposalStatus } from "@/lib/captain/contracts";
import { api } from "../api";
import { decisionErrorMessage, expiresIn, needsConfirm, noteParts, PROPOSAL_ACTION_LABEL, PROPOSAL_CTA, PROPOSAL_STATUS, readErrorMessage, shownProposalStatus } from "./format";
import { notifyCaptainChanged } from "./use-captain-state";

type ProposalBlock = Extract<CaptainBlock, { kind: "proposal" }>;

const STATUS_ICON: Record<ProposalStatus, LucideIcon> = { pending: Clock, approved: Loader2, executed: Check, declined: X, expired: Ban, failed: AlertTriangle };
const POLL_MS = 3000;
const POLL_MAX = 60;

export function ProposalStatusBadge({ status }: { status: ProposalStatus }) {
  const s = PROPOSAL_STATUS[status];
  const Icon = STATUS_ICON[status];
  return (
    <span className={`cpt-badge cpt-tone-${s.tone}`} data-status={status}>
      <Icon className={`size-3.5 ${status === "approved" ? "cpt-spin" : ""}`} aria-hidden />{s.label}
    </span>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function useNow(everyMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

export function ProposalCard({ b }: { b: ProposalBlock }) {
  const now = useNow(30_000);
  const [view, setView] = useState<CaptainProposalView | null>(null);
  const [checked, setChecked] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"approve" | "decline" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const confirmRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const url = `/api/studio/captain/proposals/${encodeURIComponent(b.proposalId)}`;

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const read = useCallback(async () => {
    const r = await api<CaptainProposalView>(url);
    if (!mountedRef.current) return;
    setChecked(true);
    if (r.ok) {
      setView(r.data);
      setReadError(null);
    } else {
      setReadError(readErrorMessage(r, "the latest status of this proposal"));
    }
  }, [url]);
  useEffect(() => {
    // Initial read from the server: the status written into the message may be days old.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void read();
  }, [read]);

  const title = view?.title ?? b.title;
  const summary = view?.summary ?? b.summary;
  const details = view?.details ?? b.details;
  const consentText = view?.consentText ?? b.consentText;
  const expiresAt = view?.expiresAt ?? b.expiresAt;
  const action = view?.action ?? b.action;
  const status = shownProposalStatus(view?.status ?? null, b.status, expiresAt, now);
  const expiry = expiresIn(expiresAt, now);
  const note = view?.decision?.note ?? null;
  // Only offer a decision the server has confirmed is still open: never on the message's own (possibly stale) copy.
  const decidable = status === "pending" && !expiry.expired && view?.status === "pending";

  // Approved = the engine is executing it. Keep re-reading until it is executed or failed (bounded).
  useEffect(() => {
    if (view?.status !== "approved") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let n = 0;
    const schedule = () => {
      if (cancelled || n >= POLL_MAX) return;
      timer = setTimeout(async () => {
        if (cancelled) return;
        if (document.visibilityState === "visible") {
          n++;
          await read();
        }
        schedule();
      }, POLL_MS);
    };
    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [view?.status, read]);

  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);

  const decide = async (decision: "approve" | "decline") => {
    setBusy(decision);
    setError(null);
    const r = await api<ProposalDecisionResult>(`${url}/decision`, { body: { decision, consentText } });
    if (!r.ok) setError(decisionErrorMessage(r));
    // Never optimistic: whatever happened, show what the server now says.
    await read();
    setBusy(null);
    setConfirming(false);
    notifyCaptainChanged();
  };

  const footerText = status === "pending" ? expiry.text : status === "expired" ? `Expired ${when(expiresAt)}` : view?.decision?.at ? `${status === "declined" ? "Declined" : "Updated"} ${when(view.decision.at)}` : "";
  const line = status === "failed" || status === "executed" ? note ?? PROPOSAL_STATUS[status].line : PROPOSAL_STATUS[status].line;

  return (
    <section id={`proposal-${b.proposalId}`} className="cpt-card scroll-mt-24 space-y-3 p-3 sm:p-5" aria-labelledby={titleId} data-block="proposal" data-status={status}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--studio-gold)]">
          <ShieldCheck className="size-4" aria-hidden />{status === "pending" ? `Needs your OK: ${PROPOSAL_ACTION_LABEL[action].toLowerCase().replace("google", "Google")}` : PROPOSAL_ACTION_LABEL[action]}
        </p>
        <ProposalStatusBadge status={status} />
      </div>
      <div>
        <h3 id={titleId} className="font-display text-lg leading-snug text-foreground">{title}</h3>
        <p className="mt-1 text-[15px] leading-6 text-foreground">{summary}</p>
      </div>
      {details.length > 0 && (
        <dl className="grid gap-x-6 gap-y-1.5 rounded-xl border border-border px-3 py-2.5 sm:grid-cols-2">
          {/* Labels repeat on multi-campaign cards (turn_on: "Campaign", "Ads that run" per campaign): key by position. */}
          {details.map((d, i) => (
            <div key={`${i}:${d.label}`} className="flex min-w-0 items-baseline justify-between gap-3 text-sm sm:block">
              <dt className="shrink-0 text-[13px] text-muted-foreground">{d.label}</dt>
              <dd className="cpt-num min-w-0 text-right font-semibold break-words text-foreground sm:text-left">{d.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {!confirming && (
        <details className="group text-sm">
          <summary className="inline-flex min-h-9 cursor-pointer list-none items-center gap-1 rounded-md text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
            What you&apos;re agreeing to
            <ChevronDown className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
          </summary>
          <p className="cpt-consent mt-2 px-3 py-2.5 text-[13.5px] leading-6" data-testid="consent">{consentText}</p>
        </details>
      )}

      <div role="status" aria-live="polite" className="space-y-1 text-sm leading-6">
        {!checked && <p className="text-muted-foreground">Checking the latest status…</p>}
        {checked && (
          <p className={status === "failed" ? "cpt-tone-bad" : status === "executed" ? "text-foreground" : "text-muted-foreground"}>
            {noteParts(line).map((x, i) => (x.href ? <a key={i} href={x.href} className="underline underline-offset-2">{x.text}</a> : <span key={i}>{x.text}</span>))}
          </p>
        )}
        {readError && <p className="text-muted-foreground">{readError}</p>}
      </div>
      {error && <p role="alert" className="flex items-start gap-2 rounded-lg bg-[var(--ozzy-error-panel)] px-3 py-2 text-sm text-foreground"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />{error}</p>}

      {confirming && (
        <div className="cpt-confirm space-y-3 p-3 sm:p-4" data-testid="confirm">
          <h4 ref={confirmRef} tabIndex={-1} className="font-semibold text-foreground focus:outline-none">
            {PROPOSAL_CTA[action].confirmTitle}
          </h4>
          <p className="cpt-consent px-3 py-2.5 text-[13.5px] leading-6" data-testid="consent">{consentText}</p>
          <p className="text-[13px] leading-5 text-muted-foreground">{action === "google_start"
                ? "The daily budget is set so that even a busy day stays at or under the amount above. Ozzy doesn't watch Google spend for you; ask any time and it reads it from Google."
                : "Meta can spend above a daily budget on some days. These limits are what Ozzy sets and watches; Meta doesn't guarantee them."}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="spellbar__cta min-h-11 rounded-xl px-4 text-sm font-semibold disabled:opacity-50" disabled={!!busy || !decidable} onClick={() => void decide("approve")}>
              {busy === "approve" ? "Approving…" : PROPOSAL_CTA[action].confirmButton}
            </button>
            <button type="button" className="cpt-ghost-btn" disabled={!!busy} onClick={() => setConfirming(false)}>Not yet</button>
          </div>
        </div>
      )}

      {!confirming && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <p className={`flex items-center gap-1.5 text-[13px] empty:hidden ${status === "pending" ? "text-foreground" : "text-muted-foreground"}`}>
            {footerText && <Clock className="size-3.5 text-muted-foreground" aria-hidden />}
            <span className="cpt-num">{footerText}</span>
          </p>
          {status === "pending" && !expiry.expired && !view && readError && (
            <button type="button" className="cpt-ghost-btn inline-flex items-center gap-1.5" onClick={() => void read()}>
              <RotateCw className="size-4" aria-hidden />Check again
            </button>
          )}
          {status === "pending" && !expiry.expired && (view || !readError) && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className="cpt-ghost-btn" disabled={!!busy || !decidable} onClick={() => void decide("decline")}>{busy === "decline" ? "Declining…" : "Decline"}</button>
              <button
                type="button"
                className="spellbar__cta min-h-11 rounded-xl px-4 text-sm font-semibold disabled:opacity-50"
                disabled={!!busy || !decidable}
                onClick={() => (needsConfirm(action) ? setConfirming(true) : void decide("approve"))}
              >
                {busy === "approve" ? "Approving…" : PROPOSAL_CTA[action].button}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
