"use client";
/* ui-design: keep middot-join — Studio brand (DESIGN.md): middots are the product's existing meta separator, ArrowRight matches the homepage spellbar CTA, the sticky Pause bar uses the Studio's night glass material */
/* ui-design: keep arrow-link — Studio brand (DESIGN.md): middots are the product's existing meta separator, ArrowRight matches the homepage spellbar CTA, the sticky Pause bar uses the Studio's night glass material */
/* ui-design: keep glass-blur — Studio brand (DESIGN.md): middots are the product's existing meta separator, ArrowRight matches the homepage spellbar CTA, the sticky Pause bar uses the Studio's night glass material */
// /ads/growth: first-time owners get welcome -> reading -> Business DNA (growth-onboarding.tsx). After "Looks good" a slim
// nav (Business DNA / First moves / Desk) holds the three screens; owners with a first action land on the desk: three lanes (Needs your approval / Ozzy handled / Business results), Pause always in
// reach (sticky on phones), the month in a few large numbers, and the tools Ozzy listens to.
import { Teaching } from "./teaching";
import { WebsiteReplyRule } from "./website-reply-rule";
import { useCallback, useState } from "react";
import { ArrowRight, ChevronDown, Copy, Dna, Inbox, Loader2, Pause, Play, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { standingApprovalText } from "@/lib/owner-growth/contracts";
import type { GrowthView } from "@/lib/owner-growth/server";
import { cn } from "@/lib/utils";
import { teamFetch } from "@/components/ads/team/team-app";
import { when } from "@/components/ads/team/team-bits";
import type { MoveId } from "@/lib/owner-growth/dna";
import { GrowthOnboarding, MilestoneLine, type SetupStep } from "./growth-onboarding";
import { DnaCard, PageHead } from "./growth-dna";
import { FirstMoves } from "./growth-moves";
import { ConnectGrid, DigestToggle } from "./growth-connections";
import { MonthSummary, Results } from "./growth-proof";
import { ApprovalCard, FOCUS, GrowthOzzy, KICKER, Tag } from "./growth-items";
import { OrganicPanel } from "./growth-organic";

const lines = (s: string) => s.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);

export type GrowthStart = SetupStep | "moves" | "desk" | "dna-confirmed" | `move:${MoveId}`;
type Section = "dna" | "moves" | "desk";
const SECTIONS: { id: Section; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: "dna", label: "Business DNA", icon: Dna }, { id: "moves", label: "First moves", icon: Sparkles }, { id: "desk", label: "Desk", icon: Inbox },
];

export function GrowthApp({ initial, start }: { initial: GrowthView; /** Dev preview only: open on this screen. */ start?: GrowthStart }) {
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  const ob = initial.onboarding;
  const onboarded = ob.briefConfirmed && (ob.hasTestAction || ob.hasLiveAction);
  const startSection: Section | null = start === "desk" ? "desk" : start === "moves" || start?.startsWith("move:") ? "moves" : start === "dna-confirmed" ? "dna" : null;
  const [section, setSection] = useState<Section | null>(start ? startSection : ob.briefConfirmed ? (onboarded ? "desk" : "moves") : null);

  const refresh = useCallback(async () => {
    const r = await teamFetch<GrowthView>("/api/ads/growth");
    if (r.ok) setView(r.data);
  }, []);
  const patch = useCallback(async (body: Record<string, unknown>, ok: string) => {
    setBusy(String(body.action));
    const r = await teamFetch<GrowthView>("/api/ads/growth", { method: "PATCH", body: JSON.stringify(body) });
    if (r.ok) { setView(r.data); toast.success(ok); } else toast.error(r.error);
    setBusy(null);
    return r.ok;
  }, []);
  const open = (s: Section) => { setSection(s); window.scrollTo({ top: 0 }); };

  if (section === null) {
    const step = start === "welcome" || start === "reading" || start === "dna" ? start : undefined;
    return <GrowthOnboarding view={view} patch={patch} busy={busy} refresh={refresh} onConfirmed={() => open("moves")} start={step} />;
  }
  return (
    <div className="lg:grid lg:grid-cols-[13rem_minmax(0,1fr)]">
      <nav aria-label="Ozzy" className="sticky top-0 z-20 border-b border-border bg-[var(--studio-ink)]/85 px-2 lg:top-16 lg:h-[calc(100dvh-4rem)] lg:border-b-0 lg:border-r lg:bg-transparent lg:px-3 lg:pt-8">
        <ul className="flex justify-center gap-1 lg:flex-col lg:justify-start">
          {SECTIONS.map((x) => (
            <li key={x.id}>
              <button type="button" onClick={() => open(x.id)} aria-current={section === x.id ? "page" : undefined}
                className={cn("flex min-h-11 w-full items-center gap-2 whitespace-nowrap rounded-xl px-2.5 text-sm leading-tight transition-colors duration-150 lg:gap-2.5 lg:px-3", FOCUS,
                  section === x.id ? "bg-[var(--studio-gold)] font-semibold text-[var(--studio-gold-ink)]" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
                <x.icon aria-hidden className="size-4" />{x.label}
                {x.id === "desk" && view.needsApproval.length > 0 && <span className="ml-auto rounded-full bg-[var(--studio-ink)]/60 px-1.5 text-xs tabular-nums">{view.needsApproval.length}<span className="sr-only"> waiting</span></span>}
              </button>
            </li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0">
        {section === "dna" && (
          <div className="mx-auto max-w-6xl space-y-10 px-4 pb-20 pt-10 sm:px-6">
            <PageHead icon={Dna} title="Your Business DNA" sub="Ozzy uses this in every reply and ad. Tap the pencil on anything to change it." />
            <DnaCard view={view} patch={patch} busy={busy} />
          </div>
        )}
        {section === "moves" && (
          <div className="mx-auto max-w-6xl px-4 pb-20 pt-10 sm:px-6">
            <FirstMoves view={view} patch={patch} busy={busy} refresh={refresh} onDesk={() => open("desk")} initialOpen={start?.startsWith("move:") ? (start.slice(5) as MoveId) : null} />
          </div>
        )}
        {section === "desk" && <Desk view={view} patch={patch} busy={busy} refresh={refresh} onSetup={() => open("moves")} />}
      </div>
    </div>
  );
}

function PauseButton({ view, patch, busy, className }: { view: GrowthView; patch: (b: Record<string, unknown>, ok: string) => Promise<boolean>; busy: string | null; className?: string }) {
  return (
    <Button size="lg" variant={view.paused ? "default" : "outline"} className={cn("min-h-12 px-5 text-base", className)}
      disabled={busy !== null || (!view.paused ? false : !view.canDecide)}
      onClick={() => patch({ action: view.paused ? "resume" : "pause" }, view.paused ? "Ozzy is back on." : "Paused. Nothing will be sent.")}>
      {busy === "pause" || busy === "resume" ? <Loader2 className="size-4 animate-spin" /> : view.paused ? <Play className="size-4" /> : <Pause className="size-4" />}
      {view.paused ? "Resume Ozzy" : "Pause Ozzy"}
    </Button>
  );
}

function Lane({ id, title, count, children, className }: { id: string; title: string; count?: number; children: React.ReactNode; className?: string }) {
  return (
    <section aria-labelledby={id} className={cn("min-w-0 space-y-3", className)}>
      <h2 id={id} className="flex items-baseline gap-2 font-display text-xl">{title}{count !== undefined && <span className="font-sans text-sm tabular-nums text-muted-foreground">{count}</span>}</h2>
      {children}
    </section>
  );
}

function Desk({ view, patch, busy, refresh, onSetup }: { view: GrowthView; patch: (b: Record<string, unknown>, ok: string) => Promise<boolean>; busy: string | null; refresh: () => Promise<void>; onSetup: () => void }) {
  const ob = view.onboarding;
  const setupDone = ob.briefConfirmed && (ob.hasTestAction || ob.hasLiveAction);
  const n = view.needsApproval.length;
  const mood = view.paused ? { form: "chill" as const, expression: "sleepy" as const, motion: "idle" as const, line: "I'm paused. Nothing goes out." }
    : n ? { form: "classic" as const, expression: "focused" as const, motion: "idle" as const, line: `${n} draft${n === 1 ? "" : "s"} waiting for you.` }
    : { form: "chill" as const, expression: "happy" as const, motion: "idle" as const, line: "All caught up." };
  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 pb-28 pt-6 sm:px-6 sm:pb-12 sm:pt-8">
      <header className="studio-rise flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <p className={cn(KICKER, "text-[var(--studio-gold)]")}>Ozzy&apos;s desk · {view.businessName}</p>
          <h1 className="font-display text-3xl leading-tight sm:text-4xl">{view.paused ? "Ozzy is paused" : n ? `${n} thing${n === 1 ? "" : "s"} need${n === 1 ? "s" : ""} you` : "You're all caught up"}</h1>
          <p className="max-w-prose text-sm text-muted-foreground">
            {view.paused ? "Nothing queued or new will be sent until you turn Ozzy back on." : view.policy ? "Ozzy replies to new inquiries inside the rule you approved and asks you about everything else." : "Ozzy drafts a reply to every new inquiry and waits for your OK."}
          </p>
        </div>
        <PauseButton view={view} patch={patch} busy={busy} className="hidden sm:inline-flex" />
      </header>

      {view.websitePilot && view.isOwner && <>
        <WebsiteReplyRule view={view} patch={patch} busy={busy} />
        <div className="max-w-2xl space-y-4">
          <Teaching history={view.pilotHistory??[]} facts={view.brief.facts} onApprove={fact=>patch({action:'approve_fact',fact},'Fact added to your business brief.')} />
        </div>
      </>}
      <div className="space-y-1.5 text-sm">
        {!view.sendingLive && (
          <p role="status" className="flex items-start gap-2 text-muted-foreground">
            <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-[var(--studio-cyan)]" />
            <span><span className="font-medium text-foreground">Practice mode.</span> Ozzy drafts replies and runs your rules, but no email goes to your customers yet. Items say &ldquo;Dry run&rdquo; when they would have sent.</span>
          </p>
        )}
        {!setupDone && (
          <p className="flex flex-wrap items-center gap-2 text-muted-foreground">
            <span aria-hidden className="size-2 shrink-0 rounded-full bg-[var(--studio-gold)]" />Ozzy hasn&apos;t shown you a first move yet.
            <button type="button" onClick={onSetup} className={cn("inline-flex min-h-10 items-center gap-1 rounded font-medium text-[var(--studio-gold)] underline underline-offset-4", FOCUS)}>See first moves<ArrowRight className="size-3.5" /></button>
          </p>
        )}
      </div>

      <MonthSummary view={view} />

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_minmax(0,1fr)] lg:gap-6">
        <div className="min-w-0">
          <GrowthOzzy mood={mood} size={72} className="relative z-10 -mb-[10px] ml-2" />
          <Lane id="needs" title="Needs your approval" count={n} className="rounded-3xl border border-[var(--studio-gold)]/35 bg-card p-4 text-card-foreground">
            {n === 0 ? (
              <p className="rounded-2xl border border-dashed border-border p-6 text-sm text-muted-foreground">Nothing waiting. New inquiries show up here when they need you.</p>
            ) : <div className="space-y-4">{view.needsApproval.map((it) => <ApprovalCard key={it.id} item={it} canDecide={view.canDecide} paused={view.paused} onDone={refresh} />)}</div>}
          </Lane>
        </div>

        <Lane id="handled" title="Ozzy handled" count={view.handled.length} className="lg:pt-[62px]">
          {view.handled.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border p-6 text-sm text-muted-foreground">Nothing yet. Open First moves to watch Ozzy answer a sample inquiry.</p>
          ) : (
            <ul className="space-y-2">
              {view.handled.map((it) => (
                <li key={it.id} className="space-y-1 rounded-2xl border border-border bg-card px-4 py-3 text-card-foreground">
                  <div className="flex flex-wrap items-center gap-2">
                    <Tag state={it.state} mode={it.mode} />
                    {it.opportunity?.mode === "test" && <span className="font-mono text-[10px] uppercase leading-tight text-muted-foreground">test inquiry</span>}
                    <span className="ml-auto text-xs text-muted-foreground">{when(it.sentAt ?? it.createdAt)}</span>
                  </div>
                  <p className="break-words text-sm">{it.subject} <span className="text-muted-foreground">to {it.recipient ?? "(no email)"}</span></p>
                  {it.reasons.length > 0 && <p className="text-xs text-muted-foreground">Why: {it.reasons.join(", ")}</p>}
                </li>
              ))}
            </ul>
          )}
        </Lane>

        <Lane id="results" title="Business results" className="lg:pt-[62px]">
          <Results view={view} onDone={refresh} />
        </Lane>
      </div>

      <section aria-labelledby="channels" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="channels" className="font-display text-2xl">Where Ozzy is listening</h2>
          <p className="text-xs text-muted-foreground">Inquiries from every channel land in one inbox. Payments make results verified.</p>
        </div>
        <ConnectGrid view={view} patch={patch} busy={busy} compact />
        <DigestToggle view={view} patch={patch} busy={busy} />
      </section>

      <OrganicPanel queryParam={typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("organic")} />

      {(ob.minutes.toBrief !== null || ob.minutes.toFirstTest !== null) && (
        <details className="group">
          <summary className={cn("inline-flex min-h-11 cursor-pointer items-center gap-2 rounded font-display text-xl", FOCUS)}>Your first 30 minutes<ChevronDown aria-hidden className="size-5 text-muted-foreground transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" /></summary>
          <div className="mt-3 max-w-2xl"><MilestoneLine minutes={ob.minutes} /></div>
        </details>
      )}

      <details className="group" id="rules">
        <summary className={cn("inline-flex min-h-11 cursor-pointer items-center gap-2 rounded font-display text-xl", FOCUS)}>Ozzy&apos;s brief and rules<ChevronDown aria-hidden className="size-5 text-muted-foreground transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" /></summary>
        <div className="mt-3 max-w-2xl"><Setup view={view} patch={patch} busy={busy} /></div>
      </details>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-[var(--studio-ink)]/90 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur sm:hidden">
        <PauseButton view={view} patch={patch} busy={busy} className="w-full" />
      </div>
    </div>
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
        {view.websitePilot ? <p>Only verified questions from Komendly’s pricing page qualify for the website rule.</p> : <div className="space-y-2">
          <p className="font-medium">1. Your inquiry link</p>
          {view.inboundUrl ? (
            <>
              <p className="text-xs text-muted-foreground">Point your website form, Zapier or email-forward webhook here (POST, JSON or form fields: name, email, phone, zip, service, message). Keep it private.</p>
              <div className="flex gap-2"><Input readOnly value={view.inboundUrl} aria-label="Your inquiry link" className="font-mono text-xs" /><Button variant="outline" className="min-h-10" onClick={() => copy(view.inboundUrl!)} aria-label="Copy inquiry link"><Copy className="size-4" /></Button></div>
              <Button variant="ghost" size="sm" className="min-h-10" onClick={() => copy(testCurl)}>Copy a test command</Button>
            </>
          ) : <p className="text-xs text-muted-foreground">The inquiry link isn&apos;t available yet (server secret missing).</p>}
        </div>}

        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void patch({ action: "brief", notifyEmail: notify, brief: {
          ...b, businessName: b.businessName, services: lines(services), serviceZips: zipList, hours: hours || undefined, responsePromise: promise || undefined,
          bookingUrl: booking || undefined, phone: phone || undefined, handoffTopics: lines(handoff), facts: b.facts, signature: signature || undefined } }, "Brief saved."); }}>
          <p className="font-medium">{!view.websitePilot && "2. "}What Ozzy may say</p>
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

        {!view.websitePilot && <div className="space-y-2">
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
        </div>}
      </CardContent>
    </Card>
  );
}
