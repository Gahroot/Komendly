"use client";
/* ui-design: keep middot-join — existing product meta separator; chevron marks a tile that opens a sheet */
/* ui-design: keep arrow-link — existing product meta separator; chevron marks a tile that opens a sheet */
// "Where Ozzy is listening": one tile per tool from the provider registry (GrowthView.proof.channels = coverageRows()),
// with its connected / stale / error state. Tapping a tile opens a focused sheet with that tool's connect steps.
// Data: GrowthView.proof (results-server.ts) and GrowthView.connections (providers-server.ts providerConnectionsView).
import { useEffect, useState } from "react";
import { BookOpen, CalendarCheck, ChevronRight, Copy, CreditCard, Globe, Loader2, Megaphone, Wrench, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { installSnippets } from "@/lib/owner-growth/onboarding";
import type { ChannelCoverage } from "@/lib/owner-growth/providers/contract";
import type { GrowthView } from "@/lib/owner-growth/server";
import { cn } from "@/lib/utils";
import { when } from "@/components/ads/team/team-bits";
import { FOCUS, KICKER, type Patch } from "./growth-items";

export const QBO_NOT_AVAILABLE = "QuickBooks connections aren't available yet. Komendly is finishing Intuit's app approval; until then, mark payments yourself on each inquiry.";

const ICON: Record<string, LucideIcon> = { web_form: Globe, meta_lead: Megaphone, jobber: Wrench, stripe: CreditCard, calcom: CalendarCheck, quickbooks: BookOpen };
const COVERS: Record<string, string> = { lead: "inquiries", booking: "bookings", quote: "quotes", invoice: "invoices", payment: "payments", customer: "customers" };
const DOT: Record<string, string> = { connected: "bg-emerald-400", stale: "bg-[var(--studio-gold)]", error: "bg-red-400", not_connected: "bg-muted-foreground/40" };
const STATE_TEXT: Record<string, string> = { connected: "Connected", stale: "Stale", error: "Needs reconnecting", not_connected: "Not connected" };

const copyText = (s: string) => navigator.clipboard?.writeText(s).then(() => toast.success("Copied."), () => toast.error("Copy failed."));

function CopyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg bg-muted px-2 py-2 text-xs">{value}</code>
        <Button type="button" size="sm" variant="outline" className="min-h-10" aria-label={`Copy ${label}`} onClick={() => void copyText(value)}><Copy className="size-4" /></Button>
      </div>
    </div>
  );
}

/** The grid of tools. `compact` = the desk's smaller tiles. */
export function ConnectGrid({ view, patch, busy, compact = false, only, single = false }: { view: GrowthView; patch: Patch; busy: string | null; compact?: boolean; /** One tile per row (narrow side columns). */ single?: boolean; /** Show just these channel keys (a first move's one connection). */ only?: string[] }) {
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("quickbooks");
    if (!q) return;
    const msg: Record<string, [boolean, string]> = {
      connected: [true, "QuickBooks connected. The first sync runs within the hour."], unavailable: [false, QBO_NOT_AVAILABLE], denied: [false, "QuickBooks wasn't connected: access was declined."],
      expired: [false, "That QuickBooks sign-in expired. Try again."], owner_only: [false, "Only the owner or an admin can connect QuickBooks."], error: [false, "QuickBooks didn't connect. Try again in a minute."],
    };
    const m = msg[q];
    if (m) (m[0] ? toast.success : toast.error)(m[1]);
    window.history.replaceState(null, "", window.location.pathname);
  }, []);
  const channels = only ? view.proof.channels.filter((c) => only.includes(c.key)) : view.proof.channels;
  const current = channels.find((c) => c.key === open) ?? null;
  return (
    <>
      <ul className={cn("grid gap-3", single ? "grid-cols-1" : compact ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3")}>
        {channels.map((c, i) => {
          const Icon = ICON[c.key] ?? Globe;
          return (
            <li key={c.key} className="studio-rise" style={{ "--rise-delay": `${i * 60}ms` } as React.CSSProperties}>
              <button type="button" onClick={() => setOpen(c.key)} aria-haspopup="dialog"
                className={cn("group flex h-full w-full items-start gap-3 rounded-2xl border bg-card p-4 text-left text-card-foreground transition-colors duration-150 hover:border-[var(--studio-gold)]/50", FOCUS,
                  c.state === "connected" ? "border-emerald-400/40" : c.state === "error" ? "border-red-400/50" : c.state === "stale" ? "border-[var(--studio-gold)]/40" : "border-border")}>
                <span aria-hidden className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-muted text-[var(--studio-gold)]"><Icon className="size-5" /></span>
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="block font-medium leading-snug">{c.label}</span>
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <span aria-hidden className={cn("size-2 shrink-0 rounded-full", DOT[c.state])} />{STATE_TEXT[c.state]}
                    {c.lastEventAt ? <span>· last event {when(c.lastEventAt)}</span> : null}
                  </span>
                  {!compact && <span className="block text-xs text-muted-foreground">Gives Ozzy {c.gives}</span>}
                </span>
                <ChevronRight aria-hidden className="mt-3 size-4 shrink-0 text-muted-foreground transition-colors duration-150 group-hover:text-foreground" />
              </button>
            </li>
          );
        })}
      </ul>
      <Sheet open={Boolean(current)} onOpenChange={(o) => !o && setOpen(null)}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
          {current && <ToolSheet channel={current} view={view} patch={patch} busy={busy} />}
        </SheetContent>
      </Sheet>
    </>
  );
}

function ToolSheet({ channel: c, view, patch, busy }: { channel: ChannelCoverage; view: GrowthView; patch: Patch; busy: string | null }) {
  return (
    <>
      <SheetHeader className="space-y-1 border-b border-border p-5 pr-12">
        <SheetTitle className="text-xl">{c.label}</SheetTitle>
        <SheetDescription>
          <span className="inline-flex items-center gap-1.5"><span aria-hidden className={cn("size-2 rounded-full", DOT[c.state])} />{STATE_TEXT[c.state]}</span>
          {" · "}{c.lastEventAt ? `last event ${when(c.lastEventAt)}` : "no events yet"} · {c.note}
        </SheetDescription>
        {c.covers?.length ? <p className="text-xs text-muted-foreground">Covers: {c.covers.map((x) => COVERS[x] ?? x).join(", ")}</p> : null}
      </SheetHeader>
      <div className="space-y-4 p-5 text-sm">
        {c.key === "web_form" ? <WebFormSteps view={view} />
          : c.key === "stripe" ? <StripeConnect view={view} patch={patch} busy={busy} />
          : c.key === "calcom" ? <CalcomConnect view={view} patch={patch} busy={busy} />
          : c.key === "quickbooks" ? <QuickBooksConnect view={view} patch={patch} busy={busy} />
          : c.key === "jobber" ? <p className="text-muted-foreground">Connect Jobber from <a className={cn("underline underline-offset-2", FOCUS)} href="/integrations/jobber">the Jobber app page</a>. Requests and paid invoices then flow in here.</p>
          : <p className="text-muted-foreground">Leads from your Facebook and Instagram lead forms land here as inquiries once your Meta page is connected to Komendly.</p>}
      </div>
    </>
  );
}

/** Copy-paste steps for the private inquiry link (Elementor, Zapier / email, plain HTML or code). */
export function WebFormSteps({ view }: { view: GrowthView }) {
  const zip = view.brief.serviceZips[0];
  const snippets = view.inboundUrl ? installSnippets(view.inboundUrl, zip) : null;
  if (!snippets) return <p className="text-muted-foreground">Your inquiry link isn&apos;t available yet. We&apos;ve been told; try again soon.</p>;
  return (
    <div className="space-y-4">
      <CopyRow label="Your private inquiry link" value={view.inboundUrl!} />
      <p className="text-xs text-muted-foreground">Keep this link private: anyone with it can send you inquiries.</p>
      <Tabs defaultValue="elementor">
        <TabsList className="w-full"><TabsTrigger value="elementor">WordPress</TabsTrigger><TabsTrigger value="zapier">Zapier / email</TabsTrigger><TabsTrigger value="code">Website code</TabsTrigger></TabsList>
        <TabsContent value="elementor"><ol className="list-decimal space-y-2 pl-5 text-sm">{snippets.elementor.map((s) => <li key={s} className="break-words">{s}</li>)}</ol></TabsContent>
        <TabsContent value="zapier"><ol className="list-decimal space-y-2 pl-5 text-sm">{snippets.zapier.map((s) => <li key={s} className="break-words">{s}</li>)}</ol></TabsContent>
        <TabsContent value="code" className="space-y-2">
          <p className="text-xs">A plain HTML form:</p>
          <pre className="overflow-x-auto rounded-lg border border-border bg-muted p-3 text-[11px]">{snippets.htmlForm}</pre>
          <Button variant="outline" size="sm" className="min-h-10" onClick={() => void copyText(snippets.htmlForm)}><Copy className="size-4" />Copy form</Button>
          <p className="text-xs">Or forward from your own code (JSON):</p>
          <pre className="overflow-x-auto rounded-lg border border-border bg-muted p-3 text-[11px]">{snippets.fetchCode}</pre>
          <Button variant="outline" size="sm" className="min-h-10" onClick={() => void copyText(snippets.fetchCode)}><Copy className="size-4" />Copy code</Button>
        </TabsContent>
      </Tabs>
      <Button variant="ghost" size="sm" className="min-h-10" onClick={() => void copyText(snippets.testCurl)}>Copy a test command</Button>
    </div>
  );
}

function StripeConnect({ view, patch, busy }: { view: GrowthView; patch: Patch; busy: string | null }) {
  const [key, setKey] = useState("");
  const stripe = view.proof.stripe;
  if (!view.canDecide) return <p className="text-muted-foreground">Only the owner or an admin can connect Stripe.</p>;
  return (
    <div className="space-y-3">
      {stripe ? (
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 text-xs text-muted-foreground">{stripe.label} · {stripe.mode === "test" ? "test mode" : "live"}{stripe.lastOkAt ? ` · synced ${when(stripe.lastOkAt)}` : ""}</p>
          <Button size="sm" variant="outline" className="min-h-10" disabled={busy !== null} onClick={() => patch({ action: "stripe_disconnect" }, "Stripe disconnected. Key deleted.")}>Disconnect</Button>
        </div>
      ) : (
        <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await patch({ action: "stripe_connect", key }, "Stripe connected.")) setKey(""); }}>
          <ol className="list-decimal space-y-2 pl-5">
            <li>In Stripe, open Developers → API keys → Create restricted key.</li>
            <li>Set <b>Invoices</b>, <b>Checkout Sessions</b> and <b>Charges and Refunds</b> to Read. Leave everything else at None.</li>
            <li>Paste the key (starts with rk_live_). Komendly stores it encrypted and can&apos;t change anything in Stripe.</li>
          </ol>
          <p className="text-xs text-muted-foreground">To link a payment to an inquiry for sure, add metadata <code>komendly_ref</code> = the inquiry id on the invoice. Otherwise a same-email match is shown as an association only.</p>
          <Label htmlFor="g-stripe">Restricted key</Label>
          <Input id="g-stripe" value={key} onChange={(e) => setKey(e.target.value)} placeholder="rk_live_..." autoComplete="off" spellCheck={false} />
          <Button type="submit" className="min-h-11 w-full" disabled={!key.trim() || busy !== null}>{busy === "stripe_connect" ? <Loader2 className="size-4 animate-spin" /> : null}Connect read-only</Button>
        </form>
      )}
      {stripe?.lastError && <p role="status" className="text-xs text-red-300">{stripe.lastError}</p>}
    </div>
  );
}

function CalcomConnect({ view, patch, busy }: { view: GrowthView; patch: Patch; busy: string | null }) {
  const [calKey, setCalKey] = useState("");
  const cal = view.connections?.calcom ?? null;
  if (!view.canDecide) return <p className="text-muted-foreground">Only the owner or an admin can connect Cal.com.</p>;
  return cal ? (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">{cal.authKind === "api_key" ? `${cal.label ?? "API key"} · webhook added for you` : "Webhook"}{cal.mode === "test" ? " · test key" : ""}{cal.lastEventAt ? ` · last booking ${when(cal.lastEventAt)}` : " · waiting for the first booking"}</p>
        <Button size="sm" variant="outline" className="min-h-10" disabled={busy !== null} onClick={() => patch({ action: "calcom_disconnect" }, "Cal.com disconnected.")}>Disconnect</Button>
      </div>
      {cal.authKind !== "api_key" && cal.webhookSecret && (
        <div className="space-y-3 rounded-xl border border-border p-3">
          <p className="text-xs text-muted-foreground">In Cal.com open Settings → Developer → Webhooks → New. Paste these two, tick Booking created, rescheduled, cancelled, Meeting ended and No-show updated, then save.</p>
          <CopyRow label="Subscriber URL" value={cal.webhookUrl} />
          <CopyRow label="Secret" value={cal.webhookSecret} />
        </div>
      )}
      {cal.lastError && <p role="status" className="text-xs text-red-300">{cal.lastError}</p>}
    </div>
  ) : (
    <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); if (await patch({ action: "calcom_connect", key: calKey.trim() || undefined }, calKey.trim() ? "Cal.com connected." : "Webhook ready: paste it into Cal.com.")) setCalKey(""); }}>
      <p className="text-muted-foreground">Paste an API key (Cal.com → Settings → Security → API keys) and Komendly adds the webhook for you. Or leave it empty to get a webhook URL and secret to paste in yourself.</p>
      <Label htmlFor="g-calcom">API key (optional)</Label>
      <Input id="g-calcom" value={calKey} onChange={(e) => setCalKey(e.target.value)} placeholder="cal_live_..." autoComplete="off" spellCheck={false} />
      <Button type="submit" className="min-h-11 w-full" disabled={busy !== null}>{busy === "calcom_connect" ? <Loader2 className="size-4 animate-spin" /> : null}{calKey.trim() ? "Connect with key" : "Use a webhook instead"}</Button>
    </form>
  );
}

function QuickBooksConnect({ view, patch, busy }: { view: GrowthView; patch: Patch; busy: string | null }) {
  const c = view.connections;
  const qb = c?.quickbooks ?? null;
  if (!view.canDecide) return <p className="text-muted-foreground">Only the owner or an admin can connect QuickBooks.</p>;
  if (qb) return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">{qb.label ?? "Company"} · {qb.mode === "test" ? "sandbox (test)" : "live"}{qb.lastOkAt ? ` · synced ${when(qb.lastOkAt)}` : " · first sync within the hour"}</p>
        <Button size="sm" variant="outline" className="min-h-10" disabled={busy !== null} onClick={() => patch({ action: "quickbooks_disconnect" }, "QuickBooks disconnected.")}>Disconnect</Button>
      </div>
      {qb.status === "error" && <a className={cn("text-xs underline", FOCUS)} href="/api/integrations/quickbooks/authorize">Reconnect QuickBooks</a>}
      {qb.lastError && <p role="status" className="text-xs text-red-300">{qb.lastError}</p>}
    </div>
  );
  return c?.quickbooksAvailable ? (
    <div className="space-y-2">
      <Button asChild className="min-h-11 w-full"><a href="/api/integrations/quickbooks/authorize">Connect QuickBooks</a></Button>
      <p className="text-xs text-muted-foreground">Read-only. Wires, ACH and checks you record as payments count as verified when they pay an invoice for someone who wrote in first.</p>
    </div>
  ) : (
    <div className="space-y-2">
      <Button variant="outline" className="min-h-11 w-full" disabled>Connect QuickBooks</Button>
      <p className="text-xs text-muted-foreground">{QBO_NOT_AVAILABLE}</p>
    </div>
  );
}

/** The opt-in weekly email (owner only). */
export function DigestToggle({ view, patch, busy }: { view: GrowthView; patch: Patch; busy: string | null }) {
  const d = view.proof.digest;
  if (!view.isOwner) return null;
  return (
    <div className="space-y-1">
      <label className="flex min-h-11 items-start gap-3 text-sm">
        <input type="checkbox" className="mt-1 size-4" checked={d.optIn} disabled={busy !== null} onChange={(e) => patch({ action: "digest", on: e.target.checked }, e.target.checked ? "Weekly email on." : "Weekly email off.")} />
        <span>Email me a weekly results summary{d.to ? ` at ${d.to}` : ""}</span>
      </label>
      {d.optIn && !d.available && <p className={KICKER}>Saved. Weekly emails start once Komendly turns them on.</p>}
      {d.lastSentAt && <p className="text-xs text-muted-foreground">Last sent {when(d.lastSentAt)}.</p>}
    </div>
  );
}
