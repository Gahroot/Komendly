"use client";
// Cal.com + QuickBooks connect controls inside "Where Ozzy is listening". Data: GrowthView.connections
// (src/lib/owner-growth/providers-server.ts providerConnectionsView). Coverage rows themselves come from the provider registry.
import { useEffect, useState } from "react";
import { Copy, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { GrowthView } from "@/lib/owner-growth/server";
import { when } from "@/components/ads/team/team-bits";

type Patch = (b: Record<string, unknown>, ok: string) => Promise<boolean>;

export const QBO_NOT_AVAILABLE = "QuickBooks connections aren't available yet. Komendly is finishing Intuit's app approval; until then, mark payments yourself on each inquiry.";

function CopyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded bg-muted/40 px-2 py-1 text-xs">{value}</code>
        <Button type="button" size="sm" variant="ghost" className="min-h-10" aria-label={`Copy ${label}`} onClick={() => navigator.clipboard?.writeText(value).then(() => toast.success("Copied."), () => toast.error("Copy failed."))}><Copy className="size-4" /></Button>
      </div>
    </div>
  );
}

export function ProviderConnect({ view, patch, busy }: { view: GrowthView; patch: Patch; busy: string | null }) {
  const [calKey, setCalKey] = useState("");
  const [calOpen, setCalOpen] = useState(false);
  const c = view.connections;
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
  if (!c) return null;
  const cal = c.calcom;
  const qb = c.quickbooks;
  return (
    <>
      <div className="space-y-2 border-t border-border pt-3">
        <p className="font-medium">Cal.com (bookings)</p>
        {cal ? (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 text-xs text-muted-foreground">{cal.authKind === "api_key" ? `${cal.label ?? "API key"} · webhook added for you` : "Webhook"}{cal.mode === "test" ? " · test key" : ""}{cal.lastEventAt ? ` · last booking ${when(cal.lastEventAt)}` : " · waiting for the first booking"}</p>
              <Button size="sm" variant="ghost" className="min-h-10" disabled={busy !== null} onClick={() => patch({ action: "calcom_disconnect" }, "Cal.com disconnected.")}>Disconnect</Button>
            </div>
            {cal.authKind !== "api_key" && cal.webhookSecret && (
              <div className="space-y-2 rounded-md border border-border p-2">
                <p className="text-xs text-muted-foreground">In Cal.com open Settings → Developer → Webhooks → New. Paste these two, tick Booking created, rescheduled, cancelled, Meeting ended and No-show updated, then save.</p>
                <CopyRow label="Subscriber URL" value={cal.webhookUrl} />
                <CopyRow label="Secret" value={cal.webhookSecret} />
              </div>
            )}
            {cal.lastError && <p role="status" className="text-xs text-red-300">{cal.lastError}</p>}
          </div>
        ) : !calOpen ? (
          <Button variant="outline" className="min-h-10 w-full" onClick={() => setCalOpen(true)}>Connect Cal.com</Button>
        ) : (
          <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); if (await patch({ action: "calcom_connect", key: calKey.trim() || undefined }, calKey.trim() ? "Cal.com connected." : "Webhook ready: paste it into Cal.com.")) { setCalKey(""); setCalOpen(false); } }}>
            <p className="text-xs text-muted-foreground">Paste an API key (Cal.com → Settings → Security → API keys) and Komendly adds the webhook for you. Or leave it empty to get a webhook URL and secret to paste in yourself.</p>
            <Label htmlFor="g-calcom">API key (optional)</Label>
            <Input id="g-calcom" value={calKey} onChange={(e) => setCalKey(e.target.value)} placeholder="cal_live_..." autoComplete="off" spellCheck={false} />
            <Button type="submit" className="min-h-10 w-full" disabled={busy !== null}>{busy === "calcom_connect" ? <Loader2 className="size-4 animate-spin" /> : null}{calKey.trim() ? "Connect with key" : "Use a webhook instead"}</Button>
          </form>
        )}
      </div>
      <div className="space-y-2 border-t border-border pt-3">
        <p className="font-medium">QuickBooks Online (payments in your books)</p>
        {qb ? (
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <p className="min-w-0 flex-1 text-xs text-muted-foreground">{qb.label ?? "Company"} · {qb.mode === "test" ? "sandbox (test)" : "live"}{qb.lastOkAt ? ` · synced ${when(qb.lastOkAt)}` : " · first sync within the hour"}</p>
              <Button size="sm" variant="ghost" className="min-h-10" disabled={busy !== null} onClick={() => patch({ action: "quickbooks_disconnect" }, "QuickBooks disconnected.")}>Disconnect</Button>
            </div>
            {qb.status === "error" && <a className="text-xs underline" href="/api/integrations/quickbooks/authorize">Reconnect QuickBooks</a>}
            {qb.lastError && <p role="status" className="text-xs text-red-300">{qb.lastError}</p>}
          </div>
        ) : c.quickbooksAvailable ? (
          <>
            <Button asChild variant="outline" className="min-h-10 w-full"><a href="/api/integrations/quickbooks/authorize">Connect QuickBooks</a></Button>
            <p className="text-xs text-muted-foreground">Read-only. Wires, ACH and checks you record as payments count as verified when they pay an invoice for someone who wrote in first.</p>
          </>
        ) : (
          <>
            <Button variant="outline" className="min-h-10 w-full" disabled>Connect QuickBooks</Button>
            <p className="text-xs text-muted-foreground">{QBO_NOT_AVAILABLE}</p>
          </>
        )}
      </div>
    </>
  );
}
