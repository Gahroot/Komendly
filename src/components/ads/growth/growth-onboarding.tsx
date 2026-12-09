"use client";

import { useEffect, useState } from "react";
import { Check, Copy, ExternalLink, Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { SUCCESS_DEFINITIONS, SUCCESS_LABELS } from "@/lib/owner-growth/contracts";
import { installSnippets, type ProposalItem } from "@/lib/owner-growth/onboarding";
import type { GrowthView } from "@/lib/owner-growth/server";
import { cn } from "@/lib/utils";

type Patch = (b: Record<string, unknown>, ok: string) => Promise<boolean>;
const lines = (s: string) => s.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
const copy = (s: string) => { void navigator.clipboard?.writeText(s); toast.success("Copied."); };

function Step({ n, title, done, active, children }: { n: number; title: string; done: boolean; active: boolean; children?: React.ReactNode }) {
  return (
    <li className={cn("rounded-2xl border p-4", active ? "border-[var(--studio-gold)]/60" : "border-border")}>
      <div className="flex items-center gap-3">
        <span aria-hidden className={cn("flex size-7 shrink-0 items-center justify-center rounded-full border font-mono text-xs", done ? "border-[var(--studio-gold)] bg-[var(--studio-gold)] text-black" : "border-border")}>{done ? <Check className="size-4" /> : n}</span>
        <h3 className="font-medium">{title}</h3>
        {done && <span className="sr-only">(done)</span>}
      </div>
      {active && <div className="mt-4 space-y-3 text-sm">{children}</div>}
    </li>
  );
}

function Source({ item }: { item: ProposalItem }) {
  return (
    <span className="ml-1 inline-flex flex-wrap items-center gap-1 align-middle text-[11px] text-muted-foreground">
      {item.assumed && <span className="rounded-full border border-amber-500/50 px-1.5 text-amber-300">our guess</span>}
      {item.sourceUrl && <a href={item.sourceUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-0.5 underline underline-offset-2">source<ExternalLink className="size-3" /></a>}
    </span>
  );
}

/** Get-started flow: URL -> brief -> connect form -> test inquiry. Collapses once a first action exists. */
export function GrowthOnboarding({ view, patch, busy, refresh }: { view: GrowthView; patch: Patch; busy: string | null; refresh: () => Promise<void> }) {
  const ob = view.onboarding;
  const b = view.brief;
  const p = ob.proposal;
  const [url, setUrl] = useState(ob.siteUrl ?? "");
  const [offer, setOffer] = useState(b.offer ?? p?.offers[0]?.text ?? "");
  const [buyer, setBuyer] = useState(b.buyer ?? p?.buyer?.text ?? "");
  const [success, setSuccess] = useState<string>(b.successDefinition ?? "");
  const [area, setArea] = useState(b.serviceArea ?? p?.serviceArea?.text ?? "");
  const [zips, setZips] = useState((b.serviceZips.length ? b.serviceZips : p?.zips ?? []).join(", "));
  const [hours, setHours] = useState(b.hours ?? p?.hours?.text ?? "");
  const [capacity, setCapacity] = useState(b.capacityPerWeek === undefined ? "" : String(b.capacityPerWeek));
  const [keep, setKeep] = useState<Record<string, boolean>>({});
  const [seeded, setSeeded] = useState(Boolean(p));
  const [skipped, setSkipped] = useState(false);

  // Fill the form once the website read lands (never overwrite what the owner typed). Adjusting state during render
  // (React's "storing information from previous renders" pattern), not in an effect.
  if (p && !seeded) {
    setSeeded(true);
    setOffer((v) => v || b.offer || p.offers[0]?.text || "");
    setBuyer((v) => v || p.buyer?.text || "");
    setArea((v) => v || p.serviceArea?.text || "");
    setZips((v) => v || p.zips.join(", "));
    setHours((v) => v || p.hours?.text || "");
  }

  // Poll while the engine reads the site.
  useEffect(() => {
    if (ob.status !== "reading") return;
    const t = setInterval(() => void refresh(), 4000);
    return () => clearInterval(t);
  }, [ob.status, refresh]);

  const siteDone = ob.status === "ready" || ob.briefConfirmed;
  const briefDone = ob.briefConfirmed;
  const connected = ob.hasTestAction || ob.hasLiveAction;
  if (briefDone && connected) return null;
  const snippets = view.inboundUrl ? installSnippets(view.inboundUrl, lines(zips).find((z) => /^\d{5}$/.test(z))) : null;
  const sourcedFacts = [...(p?.facts ?? []), ...(p?.proof ?? [])];
  const zipList = lines(zips).filter((z) => /^\d{5}$/.test(z));

  const confirm = () => {
    const chosen = sourcedFacts.filter((f) => keep[f.text] !== false);
    const facts = [...new Set([...b.facts, ...chosen.map((f) => f.text)])].slice(0, 30);
    const sources = chosen.filter((f) => f.sourceUrl).map((f) => ({ text: f.text, url: f.sourceUrl! })).slice(0, 60);
    const cap = capacity.trim() === "" ? undefined : Math.max(0, Math.min(10_000, Math.round(Number(capacity) || 0)));
    void patch({
      action: "brief", confirm: true, notifyEmail: view.notifyEmail,
      brief: {
        ...b, businessName: b.businessName || p?.businessName?.text || undefined, offer: offer.trim() || undefined, buyer: buyer.trim() || undefined,
        successDefinition: success || undefined, serviceArea: area.trim() || undefined, serviceZips: zipList, hours: hours.trim() || undefined, capacityPerWeek: cap,
        services: b.services.length ? b.services : offer.trim() ? [offer.trim()] : [], facts, sources,
      },
    }, "Brief confirmed.");
  };

  return (
    <Card className="studio-rise">
      <CardHeader>
        <CardTitle className="text-lg">Get Ozzy answering your inquiries</CardTitle>
        <CardDescription>
          About 15 minutes. Ozzy reads your site, you confirm the facts, connect your form, and see a real draft reply.
          {ob.minutes.toFirstTest !== null && ` First test action ${ob.minutes.toFirstTest} min after you signed up.`}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="space-y-3">
          <Step n={1} title="Your website" done={siteDone} active={!siteDone && !briefDone}>
            <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); void patch({ action: "site", url }, "Reading your website."); }}>
              <Label htmlFor="ob-url" className="sr-only">Business website</Label>
              <Input id="ob-url" inputMode="url" autoComplete="url" placeholder="yourbusiness.com" value={url} onChange={(e) => setUrl(e.target.value)} className="min-h-11" />
              <Button type="submit" className="min-h-11" disabled={!url.trim() || busy !== null || !view.canDecide}>{busy === "site" ? <Loader2 className="size-4 animate-spin" /> : null}Read my site</Button>
            </form>
            {ob.status === "reading" && <p role="status" className="flex items-center gap-2 text-muted-foreground"><Loader2 className="size-4 animate-spin" />{ob.message}</p>}
            {ob.status === "failed" && <p role="alert" className="text-red-300">{ob.message} You can also fill in the brief yourself in step 2.</p>}
            {!skipped && <Button variant="link" className="h-auto p-0 text-xs" onClick={() => { setSkipped(true); setSeeded(true); }}>No website? Type it in yourself</Button>}
          </Step>

          <Step n={2} title="Confirm your brief" done={briefDone} active={!briefDone && (siteDone || skipped || ob.status !== "none")}>
            {p && p.missing.length > 0 && <p className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 text-xs">Your site didn&apos;t tell us: {p.missing.join("; ")}. Please fill these in.</p>}
            <div className="space-y-1">
              <Label htmlFor="ob-offer">The one offer Ozzy leads with</Label>
              {p && p.offers.length > 1 && (
                <div className="flex flex-wrap gap-2">{p.offers.map((o) => (
                  <button key={o.text} type="button" onClick={() => setOffer(o.text)} className={cn("min-h-9 rounded-full border px-3 text-left text-xs", offer === o.text ? "border-[var(--studio-gold)]" : "border-border")}>{o.text.slice(0, 70)}</button>
                ))}</div>
              )}
              <Input id="ob-offer" value={offer} onChange={(e) => setOffer(e.target.value)} placeholder="Drain cleaning and repair" />
              {p?.offers.find((o) => o.text === offer) && <Source item={p.offers.find((o) => o.text === offer)!} />}
            </div>
            <div className="space-y-1">
              <Label htmlFor="ob-buyer">Who it&apos;s for</Label>
              <Input id="ob-buyer" value={buyer} onChange={(e) => setBuyer(e.target.value)} placeholder="Homeowners in older houses" />
              {p?.buyer && buyer === p.buyer.text && <Source item={p.buyer} />}
            </div>
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">What counts as a win</legend>
              <div className="grid gap-1 sm:grid-cols-2">{SUCCESS_DEFINITIONS.map((s) => (
                <label key={s} className="flex min-h-10 items-center gap-2 rounded-lg border border-border px-3 text-xs"><input type="radio" name="ob-success" checked={success === s} onChange={() => setSuccess(s)} />{SUCCESS_LABELS[s]}</label>
              ))}</div>
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label htmlFor="ob-area">Where you work</Label><Input id="ob-area" value={area} onChange={(e) => setArea(e.target.value)} placeholder="Austin and Round Rock" />{p?.serviceArea && area === p.serviceArea.text && <Source item={p.serviceArea} />}</div>
              <div className="space-y-1"><Label htmlFor="ob-zips">Service ZIP codes</Label><Input id="ob-zips" inputMode="numeric" value={zips} onChange={(e) => setZips(e.target.value)} placeholder="78701, 78702" /><p className="text-[11px] text-muted-foreground">Inquiries from other ZIPs come to you first.</p></div>
              <div className="space-y-1"><Label htmlFor="ob-hours">Hours</Label><Input id="ob-hours" value={hours} onChange={(e) => setHours(e.target.value)} placeholder="Mon–Fri 8am–6pm" />{p?.hours && hours === p.hours.text && <Source item={p.hours} />}</div>
              <div className="space-y-1"><Label htmlFor="ob-cap">New jobs you can take a week</Label><Input id="ob-cap" type="number" min={0} inputMode="numeric" value={capacity} onChange={(e) => setCapacity(e.target.value)} placeholder="10" /><p className="text-[11px] text-muted-foreground">0 = fully booked: Ozzy hands every inquiry to you.</p></div>
            </div>
            {sourcedFacts.length > 0 && (
              <fieldset className="space-y-1">
                <legend className="text-sm font-medium">Facts Ozzy may use (untick anything wrong)</legend>
                <ul className="max-h-60 space-y-1 overflow-y-auto pr-1">{sourcedFacts.map((f) => (
                  <li key={f.text}><label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={keep[f.text] !== false} onChange={(e) => setKeep((k) => ({ ...k, [f.text]: e.target.checked }))} /><span>{f.text}<Source item={f} /></span></label></li>
                ))}</ul>
              </fieldset>
            )}
            <p className="text-[11px] text-muted-foreground">Quiet hours and how many replies a day are set with auto-replies in Setup. Until then every reply waits for you.</p>
            <Button className="min-h-11 w-full" disabled={busy !== null || !view.canDecide || !offer.trim() || !success || (!area.trim() && !zipList.length)} onClick={confirm}>Confirm brief</Button>
          </Step>

          <Step n={3} title="Connect your inquiry form" done={connected} active={briefDone && !connected}>
            {snippets ? (
              <>
                <div className="flex gap-2"><Input readOnly value={view.inboundUrl!} className="font-mono text-xs" aria-label="Your private inquiry link" /><Button variant="outline" className="min-h-10" onClick={() => copy(view.inboundUrl!)} aria-label="Copy inquiry link"><Copy className="size-4" /></Button></div>
                <p className="text-[11px] text-muted-foreground">Keep this link private: anyone with it can send you inquiries.</p>
                <Tabs defaultValue="elementor">
                  <TabsList className="w-full"><TabsTrigger value="elementor">WordPress</TabsTrigger><TabsTrigger value="zapier">Zapier / email</TabsTrigger><TabsTrigger value="code">Website code</TabsTrigger></TabsList>
                  <TabsContent value="elementor"><ol className="list-decimal space-y-1 pl-5 text-xs">{snippets.elementor.map((s) => <li key={s} className="break-words">{s}</li>)}</ol></TabsContent>
                  <TabsContent value="zapier"><ol className="list-decimal space-y-1 pl-5 text-xs">{snippets.zapier.map((s) => <li key={s} className="break-words">{s}</li>)}</ol></TabsContent>
                  <TabsContent value="code" className="space-y-2">
                    <p className="text-xs">A plain HTML form:</p>
                    <pre className="overflow-x-auto rounded-lg border border-border bg-muted/30 p-3 text-[11px]">{snippets.htmlForm}</pre>
                    <Button variant="ghost" size="sm" onClick={() => copy(snippets.htmlForm)}><Copy className="size-4" />Copy form</Button>
                    <p className="text-xs">Or forward from your own code (JSON):</p>
                    <pre className="overflow-x-auto rounded-lg border border-border bg-muted/30 p-3 text-[11px]">{snippets.fetchCode}</pre>
                    <Button variant="ghost" size="sm" onClick={() => copy(snippets.fetchCode)}><Copy className="size-4" />Copy code</Button>
                  </TabsContent>
                </Tabs>
              </>
            ) : <p className="text-xs text-muted-foreground">Your inquiry link isn&apos;t available yet. We&apos;ve been told; try again soon.</p>}
            <div className="rounded-lg border border-border p-3">
              <p className="text-xs">See it work now: Ozzy gets a labelled test inquiry and drafts a reply. Nothing is sent to anyone.</p>
              <Button className="mt-2 min-h-11 w-full" disabled={busy !== null || !view.canDecide} onClick={async () => {
                const ok = await patch({ action: "test_inquiry" }, "Test inquiry received. Ozzy's draft is in Needs your approval.");
                if (ok) document.getElementById("needs")?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}>{busy === "test_inquiry" ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}{busy === "test_inquiry" ? "Ozzy is drafting…" : "Send a test inquiry"}</Button>
            </div>
          </Step>
        </ol>
      </CardContent>
    </Card>
  );
}
