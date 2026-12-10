"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Inbox, Mail, MessageSquare, Phone } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import { LEADS_EMPTY, LEAD_STATUSES, LEAD_STATUS_LABEL, mailHref, newCount, smsHref, telHref, type LeadStatus, type LeadView } from "@/lib/ads/running/lead-inbox";
import type { LeadsView } from "@/lib/ads/running/leads-server";
import { timeAgo } from "@/lib/ads/running/time";
import { api } from "./api";
import { useRunningShell } from "./running-shell";

type Filter = "all" | LeadStatus;
const STATUS_TONE: Record<LeadStatus, string> = {
  new: "border-primary bg-primary/15 text-foreground",
  called: "border-sky-400/60 bg-sky-400/15 text-foreground",
  booked: "border-emerald-400/60 bg-emerald-400/15 text-foreground",
  not_interested: "border-border bg-muted text-foreground",
};
const btn = "inline-flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl border border-border bg-secondary px-4 text-[15px] font-semibold transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:flex-none sm:min-w-32";

/** People who filled in a lead form on your ad. Name, when, which ad, a Call and a Text button, and one of four statuses. */
export function LeadsApp({ initial, nowIso }: { initial: LeadsView; nowIso: string }) {
  const [leads, setLeads] = useState<LeadView[]>(initial.leads);
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState<string | null>(null);
  const { adjustCounts, toast } = useRunningShell();
  const now = new Date(nowIso);
  const shown = useMemo(() => (filter === "all" ? leads : leads.filter((l) => l.status === filter)), [leads, filter]);
  const count = (s: Filter) => (s === "all" ? leads.length : leads.filter((l) => l.status === s).length);

  const setStatus = async (lead: LeadView, status: LeadStatus) => {
    if (lead.status === status) return;
    const before = lead.status;
    setError(null);
    setLeads((ls) => ls.map((l) => (l.id === lead.id ? { ...l, status } : l)));
    adjustCounts({ newLeads: (status === "new" ? 1 : 0) - (before === "new" ? 1 : 0) });
    const r = await api<{ ok: boolean }>(`/api/ads/running/leads/${lead.id}`, { method: "PATCH", body: JSON.stringify({ status }) });
    if (!r.ok) {
      setLeads((ls) => ls.map((l) => (l.id === lead.id ? { ...l, status: before } : l)));
      adjustCounts({ newLeads: (before === "new" ? 1 : 0) - (status === "new" ? 1 : 0) });
      setError(r.error);
      toast({ message: r.error }, "error");
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
      <header className="space-y-2">
        <h1 className="flex flex-wrap items-center gap-3 font-display text-balance text-3xl font-medium tracking-[-0.02em] sm:text-4xl">
          Leads
          {newCount(leads) > 0 && <span className="rounded-full bg-primary px-3 py-1 font-sans text-sm font-semibold text-primary-foreground">{newCount(leads)} new</span>}
        </h1>
        <p className="text-pretty text-lg text-muted-foreground">People who filled in the form on your ad. Call or text them yourself.</p>
      </header>

      {leads.length === 0 ? (
        <EmptyState icon={Inbox} title="No leads yet." description={LEADS_EMPTY} action={{ label: "Go to Running ads", href: "/ads/running" }} />
      ) : (
        <>
          <div role="group" aria-label="Show leads" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0 [&::-webkit-scrollbar]:hidden">
            {(["all", ...LEAD_STATUSES] as Filter[]).map((f) => (
              <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}
                className={cn("inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50", filter === f ? "border-transparent bg-foreground text-background" : "border-border text-muted-foreground hover:bg-accent hover:text-foreground")}>
                {f === "all" ? "All" : LEAD_STATUS_LABEL[f]} <span className="tabular-nums opacity-70">{count(f)}</span>
              </button>
            ))}
          </div>
          {error && <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-[15px]">{error}</p>}
          {shown.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border px-4 py-8 text-center text-[15px] text-muted-foreground">No leads here.</p>
          ) : (
            <ul className="space-y-3">
              {shown.map((l) => <LeadCard key={l.id} lead={l} now={now} onStatus={(s) => void setStatus(l, s)} />)}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function LeadCard({ lead: l, now, onStatus }: { lead: LeadView; now: Date; onStatus: (s: LeadStatus) => void }) {
  const tel = telHref(l.phone);
  const sms = smsHref(l.phone);
  const mail = mailHref(l.email);
  const who = l.name ?? "Someone";
  return (
    <li className="space-y-3 rounded-2xl border border-border bg-card/50 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words font-display text-xl font-medium leading-snug">{who}</h2>
          <p suppressHydrationWarning className="text-sm text-muted-foreground">{timeAgo(l.receivedAt, now)}{l.zip ? ` · ${l.zip}` : ""}</p>
        </div>
        <span className={cn("shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium", STATUS_TONE[l.status])}>{LEAD_STATUS_LABEL[l.status]}</span>
      </div>
      {l.source && <p className="text-sm text-muted-foreground">{l.source}</p>}

      {(tel || mail) ? (
        <div className="flex flex-wrap gap-2">
          {tel && <a href={tel} className={btn}><Phone aria-hidden className="size-4" /> Call</a>}
          {sms && <a href={sms} className={btn}><MessageSquare aria-hidden className="size-4" /> Text</a>}
          {!tel && mail && <a href={mail} className={btn}><Mail aria-hidden className="size-4" /> Email</a>}
        </div>
      ) : <p className="text-sm text-muted-foreground">They didn&apos;t leave a phone number or email.</p>}
      {l.phone && <p className="text-sm tabular-nums">{l.phone}</p>}
      {l.email && <p className="break-all text-sm">{l.email}</p>}

      {l.answers.length > 0 && (
        <details className="group rounded-xl border border-border bg-background/60 px-3 py-2 text-sm">
          <summary className="flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 font-medium marker:hidden [&::-webkit-details-marker]:hidden">What they answered <ChevronDown aria-hidden className="size-4 text-muted-foreground transition-transform group-open:rotate-180" /></summary>
          <dl className="mt-2 space-y-1.5">
            {l.answers.map((a, i) => <div key={i}><dt className="text-xs text-muted-foreground">{a.label}</dt><dd className="break-words">{a.text}</dd></div>)}
          </dl>
        </details>
      )}

      <div role="group" aria-label={`Status for ${who}`} className="flex flex-wrap gap-2">
        {LEAD_STATUSES.map((s) => (
          <button key={s} type="button" aria-pressed={l.status === s} onClick={() => onStatus(s)}
            className={cn("inline-flex min-h-11 items-center rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50", l.status === s ? STATUS_TONE[s] : "border-border text-muted-foreground hover:bg-accent hover:text-foreground")}>
            {LEAD_STATUS_LABEL[s]}
          </button>
        ))}
      </div>
    </li>
  );
}
