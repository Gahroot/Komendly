"use client";

import { useEffect, useState, type FormEvent } from "react";
import { primaryActionClass, secondaryActionClass } from "@/components/ui/action-styles";

const root = "/api/auth/reference-library/billing";
export function LibraryBilling({ canCheckout, canManage, sessionId }: { canCheckout: boolean; canManage: boolean; sessionId?: string }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!sessionId) return;
    const controller = new AbortController();
    setNote("Checking your subscription…");
    void fetch(`${root}/checkout?session_id=${encodeURIComponent(sessionId)}`, { cache: "no-store", signal: controller.signal }).then((r) => r.json()).then((data: { status?: string }) => {
      if (controller.signal.aborted) return;
      if (data.status === "active") { window.location.replace("/dashboard/references"); return; }
      setNote(data.status === "pending" ? "Payment is still processing. Refresh this page to check again." : "Checkout didn’t activate library access.");
    }).catch(() => { if (!controller.signal.aborted) setNote("Could not check your subscription. Refresh to retry."); });
    return () => controller.abort();
  }, [sessionId]);
  async function start(target: "portal" | "checkout") {
    setNote(""); setBusy(true);
    try {
      const res = await fetch(`${root}/${target}`, { method: "POST" });
      const data = await res.json() as { url?: string; error?: string };
      if (!res.ok || !data.url) { setNote(data.error ?? "Could not open Stripe. Try again."); return; }
      window.location.assign(data.url);
    } catch { setNote("Could not open Stripe. Try again."); }
    finally { setBusy(false); }
  }
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2">
      {canCheckout && <button type="button" className={primaryActionClass} disabled={busy} onClick={() => void start("checkout")}>Subscribe to the reference library</button>}
      {canManage && <button type="button" className={secondaryActionClass} disabled={busy} onClick={() => void start("portal")}>Manage library subscription</button>}
    </div>
    {note && <p role="status" className="text-sm">{note}</p>}
  </div>;
}

export function SaveReferenceMoment({ id, momentId }: { id: string; momentId: string }) {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const note = String(new FormData(event.currentTarget).get("note") ?? "");
    setBusy(true);
    try {
      const response = await fetch("/api/reference-library/selections", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, momentId, note }) });
      setStatus(response.ok ? "Saved to this workspace." : "Could not save this moment.");
    } catch { setStatus("Could not save this moment."); }
    finally { setBusy(false); }
  }
  return <details className="space-y-2 text-sm">
    <summary className="cursor-pointer rounded focus-visible:ring-2 focus-visible:ring-ring">Save this moment</summary>
    <form className="flex flex-wrap items-end gap-2" onSubmit={save}>
      <label className="grid min-w-0 gap-1">Workspace note (optional)<input name="note" maxLength={600} className="min-h-11 min-w-0 rounded-lg border border-input bg-background px-3 text-foreground focus-visible:ring-2 focus-visible:ring-ring" /></label>
      <button className={secondaryActionClass} disabled={busy} type="submit">Save moment</button>
    </form>
    {status && <p role="status">{status}</p>}
  </details>;
}
