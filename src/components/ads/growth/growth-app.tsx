"use client";

import { useCallback, useState } from "react";
import { Check, Copy, Loader2, Pause, Play, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoney } from "@/lib/ads/team/contracts";
import { standingApprovalText } from "@/lib/owner-growth/contracts";
import type { GrowthItem, GrowthView } from "@/lib/owner-growth/server";
import { cn } from "@/lib/utils";
import { teamFetch } from "@/components/ads/team/team-app";
import { when } from "@/components/ads/team/team-bits";
import { GrowthOnboarding } from "./growth-onboarding";
import { Channels, MonthSummary } from "./growth-proof";
import { MarkPaidForm } from "./growth-paid";

const STATE_LABEL: Record<string, { label: string; cls: string }> = {
  sent: { label: "Sent", cls: "border-[var(--studio-gold)]/50 text-[var(--studio-gold)]" },
  confirmed: { label: "Delivered", cls: "border-[var(--studio-gold)]/50 text-[var(--studio-gold)]" },
  approved: { label: "Approved", cls: "border-[var(--studio-cyan)]/50 text-[var(--studio-cyan)]" },
  rejected: { label: "You skipped", cls: "border-border text-muted-foreground" },
  denied: { label: "Blocked by your rules", cls: "border-border text-muted-foreground" },
  failed: { label: "Failed", cls: "border-red-500/50 text-red-300" },
  unconfirmed: { label: "May not have sent", cls: "border-amber-500/50 text-amber-300" },
  needs_approval: { label: "Needs you", cls: "border-amber-500/50 text-amber-300" },
  drafted: { label: "Drafting", cls: "border-border text-muted-foreground" },
};

function Tag({ state, mode }: { state: string; mode: string }) {
  const s = state === "approved" && mode === "dry_run" ? { label: "Dry run, not sent", cls: "border-border text-muted-foreground" }
    : state === "approved" && mode === "test" ? { label: "Test, not sent", cls: "border-border text-muted-foreground" }
    : STATE_LABEL[state] ?? { label: state, cls: "border-border text-muted-foreground" };
  return <span className={cn("rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wide", s.cls)}>{s.label}</span>;
}

const lines = (s: string) => s.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);

export function GrowthApp({ initial }: { initial: GrowthView }) {
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const r = await teamFetch<GrowthView>("/api/ads/growth");
    if (r.ok) setView(r.data);
  }, []);
  const patch = async (body: Record<string, unknown>, ok: string) => {
    setBusy(String(body.action));
    const r = await teamFetch<GrowthView>("/api/ads/growth", { method: "PATCH", body: JSON.stringify(body) });
    if (r.ok) { setView(r.data); toast.success(ok); } else toast.error(r.error);
    setBusy(null);
    return r.ok;
  };

  return (
    <div className="space-y-6">
      <header className="studio-rise flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <p className="font-mono text-xs uppercase tracking-widest text-[var(--studio-gold)]">Ozzy&apos;s desk · {view.businessName}</p>
          <h1 className="font-display text-2xl sm:text-3xl">{view.paused ? "Ozzy is paused" : view.needsApproval.length ? `${view.needsApproval.length} thing${view.needsApproval.length === 1 ? "" : "s"} need${view.needsApproval.length === 1 ? "s" : ""} you` : "You're all caught up"}</h1>
          <p className="text-sm text-muted-foreground">
            {view.paused ? "Nothing queued or new will be sent until you turn Ozzy back on." : view.policy ? "Ozzy replies to new inquiries inside the rule you approved and asks you about everything else." : "Ozzy drafts a reply to every new inquiry and waits for your OK."}
          </p>
        </div>
        <Button
          size="lg"
          variant={view.paused ? "default" : "outline"}
          className="min-h-11 w-full sm:w-auto"
          disabled={busy !== null || (!view.paused ? false : !view.canDecide)}
          onClick={() => patch({ action: view.paused ? "resume" : "pause" }, view.paused ? "Ozzy is back on." : "Paused. Nothing will be sent.")}
        >
          {busy === "pause" || busy === "resume" ? <Loader2 className="size-4 animate-spin" /> : view.paused ? <Play className="size-4" /> : <Pause className="size-4" />}
          {view.paused ? "Resume Ozzy" : "Pause Ozzy"}
        </Button>
      </header>

      {!view.sendingLive && (
        <p role="status" className="rounded-lg border border-[var(--studio-cyan)]/40 bg-[var(--studio-cyan)]/5 px-4 py-3 text-sm">
          Practice mode: Ozzy drafts replies and runs your rules, but no email goes to your customers yet. Items say &ldquo;Dry run&rdquo; when they would have sent.
        </p>
      )}

      <GrowthOnboarding view={view} patch={patch} busy={busy} refresh={refresh} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="space-y-6">
          <section aria-labelledby="needs" className="space-y-3">
            <h2 id="needs" className="text-lg font-semibold">Needs your approval</h2>
            {view.needsApproval.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border p-6 text-sm text-muted-foreground">Nothing waiting. New inquiries show up here when they need you.</p>
            ) : view.needsApproval.map((it) => <ApprovalCard key={it.id} item={it} canDecide={view.canDecide} paused={view.paused} onDone={refresh} />)}
          </section>

          <section aria-labelledby="handled" className="space-y-3">
            <h2 id="handled" className="text-lg font-semibold">Ozzy handled</h2>
            {view.handled.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border p-6 text-sm text-muted-foreground">Nothing yet. Send a test inquiry from Setup to see Ozzy work.</p>
            ) : (
              <Card className="p-0"><ul className="divide-y divide-border">
                {view.handled.map((it) => (
                  <li key={it.id} className="space-y-1 px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Tag state={it.state} mode={it.mode} />
                      {it.opportunity?.mode === "test" && <span className="font-mono text-[10px] uppercase text-muted-foreground">test inquiry</span>}
                      <span className="ml-auto text-xs text-muted-foreground">{when(it.sentAt ?? it.createdAt)}</span>
                    </div>
                    <p className="text-sm">{it.subject} <span className="text-muted-foreground">to {it.recipient ?? "(no email)"}</span></p>
                    {it.reasons.length > 0 && <p className="text-xs text-muted-foreground">Why: {it.reasons.join(", ")}</p>}
                  </li>
                ))}
              </ul></Card>
            )}
          </section>
        </div>

        <div className="space-y-6">
          <MonthSummary view={view} />
          <Results view={view} onDone={refresh} />
          <Channels view={view} patch={patch} busy={busy} />
          <Setup view={view} patch={patch} busy={busy} />
        </div>
      </div>
    </div>
  );
}

function ApprovalCard({ item, canDecide, paused, onDone }: { item: GrowthItem; canDecide: boolean; paused: boolean; onDone: () => Promise<void> }) {
  const [subject, setSubject] = useState(item.subject);
  const [text, setText] = useState(item.text);
  const [editing, setEditing] = useState(false);
  const [suppress, setSuppress] = useState(false);
  const [busy, setBusy] = useState(false);
  const o = item.opportunity;
  const review = item.state === "unconfirmed";
  const act = async (decision: "approve" | "reject") => {
    setBusy(true);
    const body = decision === "approve" ? { decision, subject, text } : { decision, suppress };
    const r = await teamFetch<{ state: string; mode: string }>(`/api/ads/growth/actions/${item.id}`, { method: "POST", body: JSON.stringify(body) });
    if (!r.ok) toast.error(r.error);
    else if (decision === "reject") toast.success("Skipped. Nothing was sent.");
    else toast.success(r.data.state === "sent" ? "Sent." : r.data.mode === "dry_run" ? "Approved. Practice mode: nothing was sent." : paused ? "Approved. It sends when you resume." : "Approved.");
    await onDone(); setBusy(false);
  };
  return (
    <Card>
      <CardHeader className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Tag state={item.state} mode={item.mode} />
          {o?.mode === "test" && <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] uppercase">test inquiry</span>}
          <span className="ml-auto text-xs text-muted-foreground">{o ? `arrived ${when(o.receivedAt)}` : when(item.createdAt)}</span>
        </div>
        <CardTitle className="text-base">{o?.name || o?.email || o?.phone || "Inquiry"}{o?.service ? ` · ${o.service}` : ""}</CardTitle>
        <CardDescription>
          {review ? "This reply may or may not have gone out. Check your sent mail or with the customer before doing anything else." : item.handoffReason ? `Ozzy handed this to you: ${item.handoffReason}.` : `Waiting because: ${item.reasons.join(", ") || "you review every reply"}.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {o && (
          <div className="rounded-lg border border-border bg-muted/30 p-3 text-sm">
            <p className="text-xs text-muted-foreground">{[o.email, o.phone, o.zip && `ZIP ${o.zip}`].filter(Boolean).join(" · ")}</p>
            {o.message && <p className="mt-1 whitespace-pre-wrap break-words">{o.message}</p>}
          </div>
        )}
        <div className="space-y-2">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Ozzy&apos;s draft {item.fallback ? "(simple holding reply)" : ""}</p>
          {editing ? (
            <>
              <Label htmlFor={`s-${item.id}`}>Subject</Label>
              <Input id={`s-${item.id}`} value={subject} onChange={(e) => setSubject(e.target.value)} />
              <Label htmlFor={`t-${item.id}`}>Message</Label>
              <Textarea id={`t-${item.id}`} rows={8} value={text} onChange={(e) => setText(e.target.value)} />
            </>
          ) : (
            <div className="rounded-lg border border-border p-3 text-sm"><p className="font-medium">{subject}</p><p className="mt-2 whitespace-pre-wrap break-words">{text}</p></div>
          )}
        </div>
        {item.recipient && <p className="text-[11px] text-muted-foreground">Ozzy adds one line at the bottom so they can ask not to be emailed again.</p>}
        {!review && canDecide && (
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <Button className="min-h-11" disabled={busy || !item.recipient} onClick={() => act("approve")}>{busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}{editing ? "Send my version" : "Approve & send"}</Button>
            <Button className="min-h-11" variant="outline" disabled={busy} onClick={() => setEditing((e) => !e)}>{editing ? "Done editing" : "Edit"}</Button>
            <Button className="min-h-11" variant="ghost" disabled={busy} onClick={() => act("reject")}><X className="size-4" />Don&apos;t send</Button>
            <label className="flex min-h-11 items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={suppress} onChange={(e) => setSuppress(e.target.checked)} />Never contact this person</label>
          </div>
        )}
        {!item.recipient && <p className="text-xs text-muted-foreground">No email address: call {o?.phone ?? "them"} yourself.</p>}
        {!canDecide && <p className="text-xs text-muted-foreground">Only the owner or an admin can approve replies.</p>}
      </CardContent>
    </Card>
  );
}

function Results({ view, onDone }: { view: GrowthView; onDone: () => Promise<void> }) {
  const r = view.results;
  const money = (m: number) => formatMoney(m, "USD");
  const mark = async (id: string, outcome: "won" | "lost") => {
    const value = outcome === "won" ? window.prompt("Job value in dollars (optional)") ?? "" : "";
    const res = await teamFetch(`/api/ads/growth/opportunities/${id}`, { method: "POST", body: JSON.stringify({ outcome, value }) });
    if (res.ok) toast.success("Saved as owner-entered."); else toast.error(res.error);
    await onDone();
  };
  const [paying, setPaying] = useState<string | null>(null);
  const stages = Object.entries(r.pipeline);
  return (
    <section aria-labelledby="results">
      <Card>
        <CardHeader>
          <CardTitle id="results" className="text-base">Business results: inquiries</CardTitle>
          <CardDescription>Last {r.windowDays} days, real inquiries only{r.testInquiries ? ` (${r.testInquiries} test${r.testInquiries === 1 ? "" : "s"} not counted)` : ""}.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <dl className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg border border-border p-2"><dt className="text-xs text-muted-foreground">Inquiries</dt><dd className="text-xl font-semibold tabular-nums">{r.inquiries}</dd></div>
            <div className="rounded-lg border border-border p-2"><dt className="text-xs text-muted-foreground">Replied</dt><dd className="text-xl font-semibold tabular-nums">{r.replied}</dd></div>
            <div className="rounded-lg border border-border p-2"><dt className="text-xs text-muted-foreground">Median reply</dt><dd className="text-xl font-semibold tabular-nums">{r.medianFirstResponseMin === null ? "–" : `${r.medianFirstResponseMin}m`}</dd></div>
          </dl>
          <div className="space-y-2">
            <p><span className="font-mono text-[10px] uppercase tracking-wide text-[var(--studio-gold)]">Verified</span> {r.verified.won ? `${r.verified.won} paid job${r.verified.won === 1 ? "" : "s"} · ${money(r.verified.valueMinor)}` : "None yet. Connect your invoicing or job system to verify payments."}</p>
            <p><span className="font-mono text-[10px] uppercase tracking-wide text-[var(--studio-cyan)]">You entered</span> {r.ownerEntered.won + r.ownerEntered.lost ? `${r.ownerEntered.won} won${r.ownerEntered.valueMinor ? ` · ${money(r.ownerEntered.valueMinor)}` : ""}, ${r.ownerEntered.lost} lost` : "Nothing yet."}{r.ownerBankRecord?.won ? ` (${r.ownerBankRecord.won} with a bank record, not verified)` : ""}</p>
            <p><span className="font-mono text-[10px] uppercase tracking-wide text-muted-foreground">Pipeline</span> {stages.length ? stages.map(([s, n]) => `${n} ${s.replace("_", " ")}`).join(" · ") : "No open inquiries."}</p>
          </div>
          {view.canDecide && r.openOpportunities.length > 0 && (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {r.openOpportunities.slice(0, 6).map((o) => o && (
                <li key={o.id} className="space-y-2 px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{o.name || o.email || o.phone}{o.stage !== "new" ? <span className="ml-2 text-xs text-muted-foreground">{o.stage.replace("_", " ")}</span> : null}</span>
                    <Button size="sm" variant="outline" className="min-h-10" onClick={() => setPaying(paying === o.id ? null : o.id)}>Paid</Button>
                    <Button size="sm" variant="ghost" className="min-h-10" onClick={() => mark(o.id, "won")}>Won</Button>
                    <Button size="sm" variant="ghost" className="min-h-10" onClick={() => mark(o.id, "lost")}>Lost</Button>
                  </div>
                  {paying === o.id && <MarkPaidForm opportunityId={o.id} onDone={async () => { setPaying(null); await onDone(); }} />}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </section>
  );
}

function Setup({ view, patch, busy }: { view: GrowthView; patch: (b: Record<string, unknown>, ok: string) => Promise<boolean>; busy: string | null }) {
  const b = view.brief;
  const [services, setServices] = useState(b.services.join("\n"));
  const [zips, setZips] = useState(b.serviceZips.join(", "));
  const [hours, setHours] = useState(b.hours ?? "");
  const [promise, setPromise] = useState(b.responsePromise ?? "");
  const [booking, setBooking] = useState(b.bookingUrl ?? "");
  const [phone, setPhone] = useState(b.phone ?? "");
  const [handoff, setHandoff] = useState(b.handoffTopics.join(", "));
  const [signature, setSignature] = useState(b.signature ?? "");
  const [notify, setNotify] = useState(view.notifyEmail ?? "");
  const [cap, setCap] = useState(view.policy?.maxSendsPerDay || 25);
  const [quiet, setQuiet] = useState(Boolean(view.policy?.quietHours));
  const [agreed, setAgreed] = useState(false);
  const zipList = lines(zips).filter((z) => /^\d{5}$/.test(z));
  const tz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "America/New_York";
  const quietHours = quiet ? { start: "21:00", end: "08:00", timezone: tz } : null;
  const expires = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10);
  const approvalText = standingApprovalText({ businessName: b.businessName || view.businessName, zips: zipList, maxSendsPerDay: cap, expiresOn: expires, quietHours });
  const testCurl = view.inboundUrl ? `curl -X POST ${view.inboundUrl} -H 'content-type: application/json' -d '{"name":"Test Person","email":"you@example.com","zip":"${zipList[0] ?? "10001"}","message":"Hi, can you quote a repair?","test":true}'` : "";
  const copy = (s: string) => { void navigator.clipboard?.writeText(s); toast.success("Copied."); };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Setup</CardTitle>
        <CardDescription>Where inquiries come from, what Ozzy may say, and what it may send without asking.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6 text-sm">
        <div className="space-y-2">
          <p className="font-medium">1. Your inquiry link</p>
          {view.inboundUrl ? (
            <>
              <p className="text-xs text-muted-foreground">Point your website form, Zapier or email-forward webhook here (POST, JSON or form fields: name, email, phone, zip, service, message). Keep it private.</p>
              <div className="flex gap-2"><Input readOnly value={view.inboundUrl} className="font-mono text-xs" /><Button variant="outline" className="min-h-10" onClick={() => copy(view.inboundUrl!)} aria-label="Copy inquiry link"><Copy className="size-4" /></Button></div>
              <Button variant="ghost" size="sm" className="min-h-10" onClick={() => copy(testCurl)}>Copy a test command</Button>
            </>
          ) : <p className="text-xs text-muted-foreground">The inquiry link isn&apos;t available yet (server secret missing).</p>}
        </div>

        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void patch({ action: "brief", notifyEmail: notify, brief: {
          ...b, businessName: b.businessName, services: lines(services), serviceZips: zipList, hours: hours || undefined, responsePromise: promise || undefined,
          bookingUrl: booking || undefined, phone: phone || undefined, handoffTopics: lines(handoff), facts: b.facts, signature: signature || undefined } }, "Brief saved."); }}>
          <p className="font-medium">2. What Ozzy may say</p>
          <Label htmlFor="g-services">Services (one per line)</Label><Textarea id="g-services" rows={3} value={services} onChange={(e) => setServices(e.target.value)} />
          <Label htmlFor="g-zips">Service-area ZIP codes</Label><Input id="g-zips" value={zips} onChange={(e) => setZips(e.target.value)} placeholder="10001, 10002" />
          <Label htmlFor="g-hours">Hours</Label><Input id="g-hours" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="Mon–Fri 8am–6pm" />
          <Label htmlFor="g-promise">What happens next</Label><Input id="g-promise" value={promise} onChange={(e) => setPromise(e.target.value)} placeholder="We call back within one business day" />
          <Label htmlFor="g-book">Booking link (optional)</Label><Input id="g-book" value={booking} onChange={(e) => setBooking(e.target.value)} placeholder="https://..." />
          <Label htmlFor="g-phone">Business phone replies may offer (optional)</Label><Input id="g-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(555) 010-2030" />
          <Label htmlFor="g-handoff">Always hand to me (comma separated)</Label><Input id="g-handoff" value={handoff} onChange={(e) => setHandoff(e.target.value)} placeholder="emergency, insurance claim" />
          <Label htmlFor="g-sig">Sign-off</Label><Input id="g-sig" value={signature} onChange={(e) => setSignature(e.target.value)} placeholder="Sam, Acme Plumbing" />
          <Label htmlFor="g-notify">Send handoffs to</Label><Input id="g-notify" type="email" value={notify} onChange={(e) => setNotify(e.target.value)} placeholder="you@business.com" />
          <Button type="submit" variant="outline" className="min-h-10 w-full" disabled={!view.canDecide || busy !== null}>Save brief</Button>
        </form>

        <div className="space-y-2">
          <p className="font-medium">3. Replies without asking</p>
          {view.policy ? (
            <p className="rounded-lg border border-[var(--studio-gold)]/40 p-3 text-xs">On (rule v{view.policy.version}{view.policy.expiresAt ? `, until ${view.policy.expiresAt.slice(0, 10)}` : ""}): {view.policy.approvalText}</p>
          ) : <p className="text-xs text-muted-foreground">Off: every reply waits for you.</p>}
          {view.isOwner && (
            <>
              <Label htmlFor="g-cap">Most replies a day</Label><Input id="g-cap" type="number" min={1} max={500} value={cap} onChange={(e) => setCap(Math.max(1, Math.min(500, Number(e.target.value) || 1)))} />
              <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={quiet} onChange={(e) => setQuiet(e.target.checked)} />No auto-replies 9pm–8am ({tz})</label>
              <p className="rounded-lg border border-border p-3 text-xs">{approvalText}</p>
              <label className="flex min-h-10 items-center gap-2"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />I approve this rule</label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button className="min-h-10 flex-1" disabled={!agreed || busy !== null || !view.paid} onClick={() => patch({ action: "policy", autoSend: true, zips: zipList, quietHours, maxSendsPerDay: cap, approvalText, agreed: true }, "Rule approved.")}>Turn on auto-replies</Button>
                {view.policy && <Button variant="outline" className="min-h-10" disabled={busy !== null} onClick={() => patch({ action: "policy", autoSend: false, agreed: true }, "Ozzy will ask before every reply.")}>Ask me every time</Button>}
              </div>
              {!view.paid && <p className="text-xs text-muted-foreground">Auto-replies need an active plan. Ozzy keeps drafting for your approval meanwhile.</p>}
            </>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
