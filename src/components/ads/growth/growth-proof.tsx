"use client";
/* ui-design: keep middot-join — existing results copy joins evidence counts with middots */
// The desk's numbers. "This month with Ozzy" (GrowthView.proof.summary, results-server.ts) as a few large numbers, and the
// "Business results" lane (GrowthView.results). Verified, owner-entered and pipeline are drawn three different ways
// (solid gold mark / dashed cyan / plain outline) and labelled in words, never by colour alone. Tests are never counted.
import { useState } from "react";
import { BadgeCheck, Clock, PenLine } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/ads/team/contracts";
import type { GrowthView } from "@/lib/owner-growth/server";
import { cn } from "@/lib/utils";
import { teamFetch } from "@/components/ads/team/team-app";
import { MarkPaidForm } from "./growth-paid";
import { KICKER } from "./growth-items";

const STAGE: Record<string, string> = { new: "New", responded: "Replied", handed_off: "With you", qualified: "Qualified", booked: "Call booked", cancelled: "Booking cancelled", no_show: "No-show", held: "Call held", quoted: "Quoted" };

/** Evidence styles, shared by the month numbers and the results lane. */
export const EVIDENCE = {
  verified: { label: "Verified", icon: BadgeCheck, box: "border border-[var(--studio-gold)]/45 border-l-4 border-l-[var(--studio-gold)]", ink: "text-[var(--studio-gold)]" },
  owner: { label: "You entered", icon: PenLine, box: "border border-dashed border-[var(--studio-cyan)]/50", ink: "text-[var(--studio-cyan)]" },
  pipeline: { label: "Pipeline", icon: Clock, box: "border border-border", ink: "text-muted-foreground" },
} as const;

function Num({ kind, value, label, sub }: { kind: keyof typeof EVIDENCE | "plain"; value: string; label: string; sub?: string }) {
  const e = kind === "plain" ? null : EVIDENCE[kind];
  const Icon = e?.icon;
  return (
    <div className={cn("rounded-2xl bg-card p-4", e?.box ?? "border border-border")}>
      <dt className={cn("flex items-center gap-1.5", KICKER, e?.ink)}>{Icon ? <Icon aria-hidden className="size-3.5" /> : null}{label}</dt>
      <dd className="mt-2 font-display text-3xl leading-none tabular-nums sm:text-4xl">{value}</dd>
      {sub ? <dd className="mt-2 text-xs text-muted-foreground">{sub}</dd> : null}
    </div>
  );
}

export function MonthSummary({ view }: { view: GrowthView }) {
  const s = view.proof.summary;
  const money = (m: number) => formatMoney(m, s.currency);
  const v = s.verified;
  const open = s.pipeline.reduce((n, p) => n + p.count, 0);
  return (
    <section aria-labelledby="month" className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="month" className="font-display text-2xl">This month with Ozzy</h2>
        <p className="text-xs text-muted-foreground">Last {s.days} days, real inquiries and payments only. Tests are never counted.</p>
      </div>
      {s.nothingHappened ? (
        <p className="text-muted-foreground">No activity in the last {s.days} days: no new inquiries, replies or payments.</p>
      ) : (
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Num kind="verified" label="Verified by your payment tools" value={money(v.cashMinor)}
            sub={`${v.outcomes ? `${v.outcomes} paid job${v.outcomes === 1 ? "" : "s"} from your inquiries` : "No paid jobs tied to an inquiry yet"}${v.refundedMinor ? ` · ${money(v.refundedMinor)} refunded` : ""}`} />
          <Num kind="owner" label="You entered" value={s.ownerEntered.valueMinor ? money(s.ownerEntered.valueMinor) : String(s.ownerEntered.won)}
            sub={s.ownerEntered.won + s.ownerEntered.lost ? `${s.ownerEntered.won} won, ${s.ownerEntered.lost} lost` : "Nothing yet"} />
          <Num kind="pipeline" label="Open pipeline" value={String(open)} sub={open ? s.pipeline.map((p) => `${p.count} ${STAGE[p.stage] ?? p.stage}`).join(", ") : "Nothing open"} />
          <Num kind="plain" label="Ozzy replied" value={String(s.handled.replied)} sub={`${s.handled.handedOff} handed to you${s.handled.practice ? ` · ${s.handled.practice} practice` : ""}`} />
        </dl>
      )}
      <div className="space-y-1.5 text-sm">
        <p className="rounded-xl bg-muted px-3 py-2"><span className="font-medium">Next:</span> {s.next}</p>
        {s.blocked.map((b) => <p key={b} role="status" className="rounded-xl border border-[var(--studio-gold)]/40 px-3 py-2 text-xs">{b}</p>)}
        <details className="group text-xs text-muted-foreground">
          <summary className="inline-flex min-h-10 cursor-pointer items-center rounded underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring">The detail behind these numbers</summary>
          <div className="mt-2 space-y-1.5">
            {v.outcomes > 0 && <p>{v.byReference} linked by invoice or job reference{v.ozzyLinked ? ` (Ozzy replied first on ${v.ozzyLinked})` : ""} · {v.associationOnly} same customer only, not counted as Ozzy&apos;s</p>}
            {v.otherPayments > 0 && <p>Plus {v.otherPayments} other payment{v.otherPayments === 1 ? "" : "s"} ({money(v.otherCashMinor)}) not tied to an inquiry.</p>}
            {s.ownerBankRecord.won > 0 && <p>{s.ownerBankRecord.won} of your entries backed by a bank record you entered ({money(s.ownerBankRecord.valueMinor)}). Still your word, not verified.</p>}
            {s.pipeline.map((p) => <p key={p.stage} className="tabular-nums">{p.count} {STAGE[p.stage] ?? p.stage}: oldest {p.oldestDays}d · typical {p.medianDays}d</p>)}
            {(s.handled.blocked > 0 || s.handled.problems > 0) && <p>{s.handled.blocked ? `${s.handled.blocked} blocked by your rules` : ""}{s.handled.blocked && s.handled.problems ? " · " : ""}{s.handled.problems ? `${s.handled.problems} failed or unconfirmed` : ""}</p>}
            <p>Waiting for you: {s.approvals.pending ? `${s.approvals.pending} (oldest ${s.approvals.oldestHours}h)` : "nothing"}</p>
            <p>Costs: {s.costs.feeMinor !== null ? `Komendly ${formatMoney(s.costs.feeMinor, "USD")}${s.costs.feeLabel ? ` (${s.costs.feeLabel})` : ""}` : "No Komendly fee"}{s.costs.trackedSpendMinor ? ` · tracked spend ${formatMoney(s.costs.trackedSpendMinor, "USD")}` : ""}</p>
            {s.costs.notes.map((n) => <p key={n}>{n}</p>)}
          </div>
        </details>
      </div>
    </section>
  );
}

/** "Business results" lane: inquiries in the window, then verified / you entered / pipeline, then mark open inquiries. */
export function Results({ view, onDone }: { view: GrowthView; onDone: () => Promise<void> }) {
  const r = view.results;
  const money = (m: number) => formatMoney(m, "USD");
  const [paying, setPaying] = useState<string | null>(null);
  const mark = async (id: string, outcome: "won" | "lost") => {
    const value = outcome === "won" ? window.prompt("Job value in dollars (optional)") ?? "" : "";
    const res = await teamFetch(`/api/ads/growth/opportunities/${id}`, { method: "POST", body: JSON.stringify({ outcome, value }) });
    if (res.ok) toast.success("Saved as owner-entered."); else toast.error(res.error);
    await onDone();
  };
  const stages = Object.entries(r.pipeline);
  const rows = [
    { k: "verified" as const, text: r.verified.won ? `${r.verified.won} paid job${r.verified.won === 1 ? "" : "s"} · ${money(r.verified.valueMinor)}` : "None yet. Connect your invoicing or job system to verify payments." },
    { k: "owner" as const, text: `${r.ownerEntered.won + r.ownerEntered.lost ? `${r.ownerEntered.won} won${r.ownerEntered.valueMinor ? ` · ${money(r.ownerEntered.valueMinor)}` : ""}, ${r.ownerEntered.lost} lost` : "Nothing yet."}${r.ownerBankRecord?.won ? ` (${r.ownerBankRecord.won} with a bank record, not verified)` : ""}` },
    { k: "pipeline" as const, text: stages.length ? stages.map(([s, n]) => `${n} ${(STAGE[s] ?? s.replace("_", " ")).toLowerCase()}`).join(" · ") : "No open inquiries." },
  ];
  return (
    <div className="space-y-3 text-sm">
      <p className="text-xs text-muted-foreground">Last {r.windowDays} days, real inquiries only{r.testInquiries ? ` (${r.testInquiries} test${r.testInquiries === 1 ? "" : "s"} not counted)` : ""}.</p>
      <dl className="grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl border border-border p-2"><dt className="text-xs text-muted-foreground">Inquiries</dt><dd className="font-display text-2xl tabular-nums">{r.inquiries}</dd></div>
        <div className="rounded-xl border border-border p-2"><dt className="text-xs text-muted-foreground">Replied</dt><dd className="font-display text-2xl tabular-nums">{r.replied}</dd></div>
        <div className="rounded-xl border border-border p-2"><dt className="text-xs text-muted-foreground">Median reply</dt><dd className="font-display text-2xl tabular-nums">{r.medianFirstResponseMin === null ? "–" : `${r.medianFirstResponseMin}m`}</dd></div>
      </dl>
      <ul className="space-y-2">
        {rows.map(({ k, text }) => {
          const e = EVIDENCE[k];
          const Icon = e.icon;
          return (
            <li key={k} className={cn("rounded-xl bg-card px-3 py-2.5", e.box)}>
              <p className={cn("flex items-center gap-1.5", KICKER, e.ink)}><Icon aria-hidden className="size-3.5" />{e.label}</p>
              <p className="mt-1">{text}</p>
            </li>
          );
        })}
      </ul>
      {view.canDecide && r.openOpportunities.length > 0 && (
        <div className="space-y-2">
          <p className={KICKER}>Mark how it went</p>
          <ul className="divide-y divide-border rounded-xl border border-border">
            {r.openOpportunities.slice(0, 6).map((o) => o && (
              <li key={o.id} className="space-y-2 px-3 py-2">
                <div className="flex flex-wrap items-center gap-1">
                  <span className="min-w-0 flex-1 basis-32 truncate">{o.name || o.email || o.phone}{o.stage !== "new" ? <span className="ml-2 text-xs text-muted-foreground">{STAGE[o.stage] ?? o.stage}</span> : null}</span>
                  <Button size="sm" variant="outline" className="min-h-10" aria-expanded={paying === o.id} onClick={() => setPaying(paying === o.id ? null : o.id)}>Paid</Button>
                  <Button size="sm" variant="ghost" className="min-h-10" onClick={() => mark(o.id, "won")}>Won</Button>
                  <Button size="sm" variant="ghost" className="min-h-10" onClick={() => mark(o.id, "lost")}>Lost</Button>
                </div>
                {paying === o.id && <MarkPaidForm opportunityId={o.id} onDone={async () => { setPaying(null); await onDone(); }} />}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
