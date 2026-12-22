"use client";

import { useActionState, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronDown, CirclePause, Play, Radio, ShieldCheck, Sparkles, TriangleAlert } from "lucide-react";
import { claimsOf } from "@/lib/follow-up/outcomes";
import { actionProps, outcomeProps, sourceProps, type HistoryRow, type NextCreative, type StoreConstraint, type WorkflowState } from "@/lib/follow-up/live";
import { updateLive } from "./actions";

const surface = "min-w-0 rounded-2xl border border-[#e6e1ef] bg-white shadow-[0_2px_4px_#23163b05]";
const outline = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600";
const button = `inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${outline}`;
const primary = `${button} bg-[#6038c5] text-white hover:bg-[#4e2ba9]`;
const quiet = `${button} border border-[#ded7eb] bg-white text-[#35274d] hover:bg-violet-50`;
const muted = "text-[#625970]";
const WHEN_FMT = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
const MONEY_FMTS = new Map<string, Intl.NumberFormat>();
const when = (t: number) => `${WHEN_FMT.format(t)} UTC`;
const money = (minor: number, cur: string | null) => {
  const key = cur ?? "USD";
  let fmt = MONEY_FMTS.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat("en", { style: "currency", currency: key });
    if (MONEY_FMTS.size >= 32) {
      const oldest = MONEY_FMTS.keys().next().value;
      if (oldest !== undefined) MONEY_FMTS.delete(oldest);
    }
    MONEY_FMTS.set(key, fmt);
  }
  return fmt.format(minor / 100);
};
const REASONS: Record<string, string> = {
  paid: "Buyer completed the purchase, so Ozzy stopped.", opted_out: "Buyer hasn't agreed to marketing email or unsubscribed, so Ozzy stopped.",
  existing_flow_acted: "Shopify's own abandoned-checkout email already handled this buyer, so Ozzy stood down.", paused: "You paused Ozzy.",
  disconnected: "Shopify access was lost.", rule_changed: "You changed the rule, so the old follow-up was dropped.", subscription_ended: "Your plan ended.",
  ineligible: "Buyer already ordered again.", contact_cap: "This buyer already got a follow-up from Ozzy this week, so Ozzy didn't send another.", delivery_uncertain: "A send may have happened but wasn't confirmed. Check before resending.",
  prior_attempt_unresolved: "A send may have happened but wasn't confirmed. Check before resending.", state_unknown: "Ozzy couldn't confirm the buyer's current state, so it held.",
};
const reasonText = (r: string | null) => (r && (REASONS[r] ?? r)) || "";

type Summary = { opportunities: number; delivered: number; stopped: number; needsReview: number; queued: number; verifiedOrders: number; adOrders: number; adRevenueMinor: number; matchedRevenueMinor: number; associatedOrders: number; associatedRevenueMinor: number; currency: string | null };

function Row({ title, meta, detail, children }: { title: string; meta: string; detail: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="border-t border-[#efeaf6] first:border-t-0">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`flex min-h-12 w-full items-center gap-3 py-2.5 text-left ${outline}`}>
        <span className="min-w-0 grow"><span className="block truncate text-sm font-semibold text-[#211631]">{title}</span><span className={`block text-xs ${muted}`}>{meta}</span></span>
        <ChevronDown size={16} aria-hidden className={`shrink-0 text-[#625970] transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <div className="pb-3"><p className={`text-sm ${muted}`}>{detail}</p>{children}</div>}
    </li>
  );
}

export function LivePanel({ state, summary, history, next, focus = null, shop, canActivate, ruleChanged = false }: { state: WorkflowState | null; summary: Summary; history: HistoryRow[]; next: NextCreative | null; focus?: StoreConstraint | null; shop: string | null; canActivate: boolean; ruleChanged?: boolean }) {
  const [result, act, busy] = useActionState(updateLive, null);
  const acts = history.flatMap((r) => { const p = r.name === "follow_up_action" ? actionProps.safeParse(r.props) : null; return p?.success ? [{ id: r.id, ...p.data }] : []; });
  const outs = history.flatMap((r) => { const p = r.name === "follow_up_outcome" ? outcomeProps.safeParse(r.props) : null; const c = p?.success ? claimsOf(p.data) : null; return p?.success && c && (c.linked || c.association) ? [{ id: r.id, ...p.data, claims: c }] : []; });
  const srcCount = history.filter((r) => r.name === "follow_up_source_event" && sourceProps.safeParse(r.props).success).length;
  const attention = acts.filter((a) => a.status === "needs_review" || a.status === "handoff");
  const handled = acts.filter((a) => a.status !== "needs_review" && a.status !== "handoff").slice(0, 12);
  const live = state?.status === "active";
  const failing = state?.sync.failingStep;

  if (!state) return (
    <section className={`${surface} p-4 sm:p-5`} aria-labelledby="live-title">
      <h2 id="live-title" className="flex items-center gap-2 text-base font-bold text-[#211631]"><Radio size={17} className="text-[#6038c5]" aria-hidden /> Put Ozzy to work on {shop ?? "your store"}</h2>
      <p className={`mt-1 text-sm ${muted}`}>Ozzy watches new checkouts and orders every 5 minutes, stands down when Shopify&apos;s own emails already act, and shows you only Shopify-confirmed sales.</p>
      <form action={act} className="mt-3"><input type="hidden" name="action" value="activate" />
        <button className={primary} disabled={busy || !canActivate}><Play size={15} aria-hidden />{busy ? "Starting…" : "Go live with this rule"}</button>
      </form>
      {!canActivate && <p className={`mt-2 text-xs ${muted}`}>Approve a rule above and connect your Shopify store first.</p>}
      {result && <p role="status" className={`mt-2 text-sm ${result.ok ? "text-[#176542]" : "text-[#8a2c1d]"}`}>{result.message}</p>}
    </section>
  );

  return (
    <section className="grid gap-3" aria-labelledby="week-title">
      <div className={`${surface} p-4 sm:p-5`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="week-title" className="text-base font-bold text-[#211631]">Ozzy this week</h2>
            <p className={`mt-0.5 text-xs ${muted}`}>{failing ? <span className="inline-flex items-center gap-1 text-[#8a2c1d]"><TriangleAlert size={13} aria-hidden /> Can&apos;t read Shopify ({failing}): {state.sync.error}</span>
              : live ? `${state.testMode ? "Test mode (allowlisted inboxes only) on" : "Live on"} ${state.shopDomain}${state.sync.lastOkAt ? ` · last checked ${when(state.sync.lastOkAt)}` : " · first check within 5 minutes"}` : "Paused. Nothing new is sent."}</p>
          </div>
          <form action={act}><input type="hidden" name="action" value={live ? "pause" : "resume"} />
            <button className={live ? quiet : primary} disabled={busy}>{live ? <><CirclePause size={15} aria-hidden /> Pause Ozzy</> : <><Play size={15} aria-hidden /> Resume</>}</button>
          </form>
        </div>
        {ruleChanged && <form action={act} className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-[#fff1d6] p-3"><input type="hidden" name="action" value="activate" />
          <p className="min-w-0 grow text-sm text-[#5c3c0c]">You edited your rule. Ozzy is still using the previous one.</p>
          <button className={primary} disabled={busy}>Use the updated rule</button></form>}
        {result && <p role="status" className={`mt-2 text-sm ${result.ok ? "text-[#176542]" : "text-[#8a2c1d]"}`}>{result.message}</p>}
        <dl className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[["Sales from your Komendly ads", summary.adOrders ? `${money(summary.adRevenueMinor, summary.currency)} · ${summary.adOrders}` : "None yet"],
            ["Sales through Ozzy's email link", summary.matchedRevenueMinor ? money(summary.matchedRevenueMinor, summary.currency) : "None yet"],
            ["Buyer activity seen", String(summary.opportunities)],
            ["Follow-ups sent / stopped", `${summary.delivered} / ${summary.stopped}`]].map(([k, v]) => (
            <div key={k} className="rounded-xl bg-[#f7f4fc] p-3"><dt className={`text-xs ${muted}`}>{k}</dt><dd className="mt-1 text-lg font-bold text-[#211631]">{v}</dd></div>))}
        </dl>
        {summary.associatedOrders > 0 && <p className={`mt-3 text-xs ${muted}`}>{summary.associatedOrders} buyer{summary.associatedOrders === 1 ? "" : "s"} Ozzy emailed ordered within 14 days ({money(summary.associatedRevenueMinor, summary.currency)}). That&apos;s timing only, so it isn&apos;t counted as Ozzy&apos;s result.</p>}
        <p className={`mt-3 flex items-start gap-2 text-xs ${muted}`}><ShieldCheck size={14} className="mt-0.5 shrink-0" aria-hidden /> Sales count only when Shopify confirms the order and records the buyer&apos;s visit through a Komendly ad or Ozzy&apos;s email link. Each order counts once. Replies go straight to your inbox. Test orders and test-mode sends never count.</p>
      </div>

      {focus && <div className={`${surface} p-4 sm:p-5`}>
        <h3 className="text-sm font-bold text-[#211631]">What&apos;s holding sales back: {focus.label.toLowerCase()}</h3>
        <p className={`mt-1 text-sm ${muted}`}>{focus.evidence}{focus.confidence !== "measured" ? " Early read: Ozzy re-checks as more orders come in." : ""}</p>
      </div>}

      {next && <div className={`${surface} border-[#cbbdf0] p-4 sm:p-5`}>
        <h3 className="flex items-center gap-2 text-sm font-bold text-[#211631]"><Sparkles size={16} className="text-[#6038c5]" aria-hidden /> Your next ad</h3>
        <p className="mt-1 text-sm text-[#35274d]">{next.reason}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link className={primary} href={`/studio?${new URLSearchParams({ prompt: next.prompt })}`}>Make it in Studio <ArrowUpRight size={14} aria-hidden /></Link>
          {next.handle && <Link className={quiet} href={`/ads/start?${new URLSearchParams({ url: `https://${state.shopDomain}/products/${next.handle}`, goal: "auto" })}`}>Ad Pack <ArrowUpRight size={14} aria-hidden /></Link>}
        </div>
      </div>}

      <div className={`${surface} p-4 sm:p-5`}>
        <h3 className="text-sm font-bold text-[#211631]">Needs your attention <span className={`font-normal ${muted}`}>({attention.length})</span></h3>
        {attention.length ? <ul className="mt-1">{attention.map((a) => <Row key={a.id} title={a.kind === "conversion" ? "Checkout follow-up held" : "Refill reminder held"} meta={when(a.at)} detail={reasonText(a.reason)}>{a.reason !== "delivery_uncertain" && a.reason !== "prior_attempt_unresolved" && <form action={act} className="mt-2"><input type="hidden" name="action" value="retry" /><input type="hidden" name="id" value={a.id} /><button className={quiet} disabled={busy}>Try again</button></form>}</Row>)}</ul>
          : <p className={`mt-1 text-sm ${muted}`}>Nothing needs you right now.</p>}
      </div>

      <div className={`${surface} p-4 sm:p-5`}>
        <h3 className="text-sm font-bold text-[#211631]">Ozzy handled</h3>
        {handled.length ? <ul className="mt-1">{handled.map((a) => <Row key={a.id} title={(a.test ? "Test · " : "") + (a.status === "sent" ? (a.kind === "conversion" ? "Checkout follow-up sent" : "Refill reminder sent") : a.status === "queued" ? `Scheduled for ${when(a.dueAt)}` : "Stopped")}
          meta={`${when(a.at)} · Shopify ${a.kind === "conversion" ? "checkout" : "order"}`} detail={a.status === "sent" ? `Accepted by the mail server (receipt ${a.receiptId}). Source: ${a.recordId}.` : a.status === "queued" ? `Ozzy will re-check Shopify right before sending. Source: ${a.recordId}.` : `${reasonText(a.reason)} Source: ${a.recordId}.`} />)}</ul>
          : <p className={`mt-1 text-sm ${muted}`}>{srcCount ? "Buyer activity is coming in. Nothing qualified for a follow-up yet." : "Listening for new checkouts and orders."}</p>}
      </div>

      <div className={`${surface} p-4 sm:p-5`}>
        <h3 className="text-sm font-bold text-[#211631]">Outcomes</h3>
        {outs.length ? <ul className="mt-1">{outs.map((o) => <Row key={o.id} title={`${o.orderName} · ${money(o.amountMinor - o.refundedMinor, o.currency)}${o.refundedMinor ? " after refund" : ""}`} meta={o.claims.linked ? `${[o.claims.acquisition ? "From a Komendly ad" : null, o.claims.assist ? (o.claims.acquisition ? "then back through Ozzy's email" : "Came back through Ozzy's email") : null].filter(Boolean).join(", ")} · verified by Shopify` : "Ordered after Ozzy's email · timing only, not counted"} detail={o.matchEvidence ?? ""} />)}</ul>
          : <p className={`mt-1 text-sm ${muted}`}>No confirmed sales yet. Unknown stays unknown: Ozzy never guesses.</p>}
      </div>
    </section>
  );
}
