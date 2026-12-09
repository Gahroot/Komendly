"use client";
// Owner growth batch 2: the rolling month (verified vs owner-entered vs pipeline), per-channel coverage, Stripe read-only
// connect and the opt-in weekly email. Every number comes from GrowthView.proof (src/lib/owner-growth/results-server.ts).
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoney } from "@/lib/ads/team/contracts";
import type { GrowthView } from "@/lib/owner-growth/server";
import { cn } from "@/lib/utils";
import { when } from "@/components/ads/team/team-bits";
import { ProviderConnect } from "./growth-connections";

type Patch = (b: Record<string, unknown>, ok: string) => Promise<boolean>;
const STAGE: Record<string, string> = { new: "New", responded: "Replied", handed_off: "With you", qualified: "Qualified", booked: "Call booked", cancelled: "Booking cancelled", no_show: "No-show", held: "Call held", quoted: "Quoted" };
const COVERS: Record<string, string> = { lead: "inquiries", booking: "bookings", quote: "quotes", invoice: "invoices", payment: "payments", customer: "customers" };
const DOT: Record<string, string> = { connected: "bg-emerald-400", stale: "bg-[var(--studio-gold)]", error: "bg-red-400", not_connected: "bg-muted-foreground/40" };
const STATE_TEXT: Record<string, string> = { connected: "Connected", stale: "Stale", error: "Needs reconnecting", not_connected: "Not connected" };

export function MonthSummary({ view }: { view: GrowthView }) {
  const s = view.proof.summary;
  const money = (m: number) => formatMoney(m, s.currency);
  const v = s.verified;
  return (
    <section aria-labelledby="month">
      <Card>
        <CardHeader>
          <CardTitle id="month" className="text-base">This month with Ozzy</CardTitle>
          <CardDescription>Last {s.days} days, real inquiries and payments only. Tests are never counted.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {s.nothingHappened ? (
            <p className="text-muted-foreground">No activity in the last {s.days} days: no new inquiries, replies or payments.</p>
          ) : (
            <>
              <div className="rounded-lg border border-border p-3">
                <p className="font-mono text-[10px] uppercase tracking-wide text-[var(--studio-gold)]">Verified by your payment tools</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">{money(v.cashMinor)}</p>
                <p className="text-xs text-muted-foreground">
                  {v.outcomes ? `${v.outcomes} paid job${v.outcomes === 1 ? "" : "s"} from your inquiries` : "No paid jobs tied to an inquiry yet"}
                  {v.refundedMinor ? ` · ${money(v.refundedMinor)} refunded` : ""}
                </p>
                {v.outcomes > 0 && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {v.byReference} linked by invoice or job reference{v.ozzyLinked ? ` (Ozzy replied first on ${v.ozzyLinked})` : ""} · {v.associationOnly} same customer only, not counted as Ozzy&apos;s
                  </p>
                )}
                {v.otherPayments > 0 && <p className="mt-1 text-xs text-muted-foreground">Plus {v.otherPayments} other payment{v.otherPayments === 1 ? "" : "s"} ({money(v.otherCashMinor)}) not tied to an inquiry.</p>}
              </div>
              <p><span className="font-mono text-[10px] uppercase tracking-wide text-[var(--studio-cyan)]">You entered</span>{" "}
                {s.ownerEntered.won + s.ownerEntered.lost ? `${s.ownerEntered.won} won${s.ownerEntered.valueMinor ? ` · ${money(s.ownerEntered.valueMinor)}` : ""}, ${s.ownerEntered.lost} lost` : "Nothing yet."}</p>
              {s.ownerBankRecord.won > 0 && <p className="text-xs text-muted-foreground">{s.ownerBankRecord.won} of these backed by a bank record you entered ({money(s.ownerBankRecord.valueMinor)}). Still your word, not verified.</p>}
              <div>
                <p className="font-mono text-[10px] uppercase tracking-wide text-muted-foreground">Open pipeline</p>
                {s.pipeline.length ? (
                  <ul className="mt-1 space-y-1">
                    {s.pipeline.map((p) => (
                      <li key={p.stage} className="flex justify-between gap-2 tabular-nums"><span>{p.count} {STAGE[p.stage] ?? p.stage}</span><span className="text-xs text-muted-foreground">oldest {p.oldestDays}d · typical {p.medianDays}d</span></li>
                    ))}
                  </ul>
                ) : <p className="text-muted-foreground">Nothing open.</p>}
              </div>
              <p><span className="font-mono text-[10px] uppercase tracking-wide text-muted-foreground">Ozzy handled</span>{" "}
                {s.handled.replied} replied · {s.handled.handedOff} handed to you{s.handled.practice ? ` · ${s.handled.practice} practice` : ""}{s.handled.blocked ? ` · ${s.handled.blocked} blocked by your rules` : ""}{s.handled.problems ? ` · ${s.handled.problems} failed or unconfirmed` : ""}</p>
              <p><span className="font-mono text-[10px] uppercase tracking-wide text-muted-foreground">Waiting for you</span>{" "}
                {s.approvals.pending ? `${s.approvals.pending} (oldest ${s.approvals.oldestHours}h)` : "Nothing"}</p>
            </>
          )}
          <p><span className="font-mono text-[10px] uppercase tracking-wide text-muted-foreground">Costs</span>{" "}
            {s.costs.feeMinor !== null ? `Komendly ${formatMoney(s.costs.feeMinor, "USD")}${s.costs.feeLabel ? ` (${s.costs.feeLabel})` : ""}` : "No Komendly fee"}
            {s.costs.trackedSpendMinor ? ` · tracked spend ${formatMoney(s.costs.trackedSpendMinor, "USD")}` : ""}</p>
          {s.costs.notes.map((n) => <p key={n} className="text-xs text-muted-foreground">{n}</p>)}
          {s.blocked.map((b) => <p key={b} role="status" className="rounded-md border border-[var(--studio-gold)]/40 px-3 py-2 text-xs">{b}</p>)}
          <p className="rounded-md bg-muted/40 px-3 py-2"><span className="font-medium">Next:</span> {s.next}</p>
        </CardContent>
      </Card>
    </section>
  );
}

export function Channels({ view, patch, busy }: { view: GrowthView; patch: Patch; busy: string | null }) {
  const [key, setKey] = useState("");
  const [open, setOpen] = useState(false);
  const stripe = view.proof.stripe;
  const d = view.proof.digest;
  return (
    <section aria-labelledby="channels">
      <Card>
        <CardHeader>
          <CardTitle id="channels" className="text-base">Where Ozzy is listening</CardTitle>
          <CardDescription>Inquiries from every channel land in one inbox. Payments make results verified.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <ul className="space-y-2">
            {view.proof.channels.map((c) => (
              <li key={c.key} className="flex items-start gap-2">
                <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOT[c.state])} />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap justify-between gap-x-2"><span className="font-medium">{c.label}</span><span className="text-xs text-muted-foreground">{STATE_TEXT[c.state]}</span></p>
                  <p className="text-xs text-muted-foreground">{c.gives} · {c.lastEventAt ? `last event ${when(c.lastEventAt)}` : "no events yet"} · {c.note}</p>
                  {c.covers?.length ? <p className="text-[11px] text-muted-foreground/80">Covers: {c.covers.map((x) => COVERS[x] ?? x).join(", ")}</p> : null}
                </div>
              </li>
            ))}
          </ul>
          {view.canDecide && (
            <div className="space-y-2 border-t border-border pt-3">
              <p className="font-medium">Stripe (read-only)</p>
              {stripe ? (
                <div className="flex items-center gap-2">
                  <p className="min-w-0 flex-1 text-xs text-muted-foreground">{stripe.label} · {stripe.mode === "test" ? "test mode" : "live"}{stripe.lastOkAt ? ` · synced ${when(stripe.lastOkAt)}` : ""}</p>
                  <Button size="sm" variant="ghost" className="min-h-10" disabled={busy !== null} onClick={() => patch({ action: "stripe_disconnect" }, "Stripe disconnected. Key deleted.")}>Disconnect</Button>
                </div>
              ) : !open ? (
                <Button variant="outline" className="min-h-10 w-full" onClick={() => setOpen(true)}>Connect Stripe</Button>
              ) : (
                <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); if (await patch({ action: "stripe_connect", key }, "Stripe connected.")) { setKey(""); setOpen(false); } }}>
                  <ol className="list-decimal space-y-1 pl-4 text-xs text-muted-foreground">
                    <li>In Stripe, open Developers → API keys → Create restricted key.</li>
                    <li>Set <b>Invoices</b>, <b>Checkout Sessions</b> and <b>Charges and Refunds</b> to Read. Leave everything else at None.</li>
                    <li>Paste the key (starts with rk_live_). Komendly stores it encrypted and can&apos;t change anything in Stripe.</li>
                  </ol>
                  <p className="text-xs text-muted-foreground">To link a payment to an inquiry for sure, add metadata <code>komendly_ref</code> = the inquiry id on the invoice. Otherwise a same-email match is shown as an association only.</p>
                  <Label htmlFor="g-stripe">Restricted key</Label>
                  <Input id="g-stripe" value={key} onChange={(e) => setKey(e.target.value)} placeholder="rk_live_..." autoComplete="off" spellCheck={false} />
                  <Button type="submit" className="min-h-10 w-full" disabled={!key.trim() || busy !== null}>{busy === "stripe_connect" ? <Loader2 className="size-4 animate-spin" /> : null}Connect read-only</Button>
                </form>
              )}
              {stripe?.lastError && <p role="status" className="text-xs text-red-300">{stripe.lastError}</p>}
              <ProviderConnect view={view} patch={patch} busy={busy} />
              <p className="text-xs text-muted-foreground">Jobber: connect it from <a className="underline" href="/integrations/jobber">the Jobber app page</a>. Requests and paid invoices then flow in here.</p>
            </div>
          )}
          {view.isOwner && (
            <div className="space-y-1 border-t border-border pt-3">
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1 size-4" checked={d.optIn} disabled={busy !== null} onChange={(e) => patch({ action: "digest", on: e.target.checked }, e.target.checked ? "Weekly email on." : "Weekly email off.")} />
                <span>Email me a weekly results summary{d.to ? ` at ${d.to}` : ""}</span>
              </label>
              {d.optIn && !d.available && <p className="text-xs text-muted-foreground">Saved. Weekly emails start once Komendly turns them on.</p>}
              {d.lastSentAt && <p className="text-xs text-muted-foreground">Last sent {when(d.lastSentAt)}.</p>}
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
