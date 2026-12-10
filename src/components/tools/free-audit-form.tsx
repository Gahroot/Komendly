"use client";
// /free-audit form: website (required), Facebook Page (optional), email (the report link goes there). No card.
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { btn, field } from "./freebie-ui";

export function FreeAuditForm() {
  const [website, setWebsite] = useState("");
  const [facebook, setFacebook] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function run(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const r = await fetch("/api/free-audit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ website, facebook, email }) }).catch(() => null);
    const j = (await r?.json().catch(() => null)) as { token?: string; error?: string } | null;
    if (r?.ok && j?.token) { window.location.assign(`/free-audit/report/${j.token}`); return; }
    setError(j?.error ?? "Something went wrong. Please try again.");
    setBusy(false);
  }
  return (
    <form onSubmit={run} className="glass space-y-4 rounded-2xl p-5 sm:p-6" aria-label="Free account audit">
      <label className="block text-sm font-medium">Your website
        <input className={`${field} mt-1.5`} value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="yourbusiness.com" inputMode="url" autoComplete="url" required />
      </label>
      <label className="block text-sm font-medium">Your Facebook Page <span className="font-normal text-muted-foreground">(optional)</span>
        <input className={`${field} mt-1.5`} value={facebook} onChange={(e) => setFacebook(e.target.value)} placeholder="facebook.com/yourpage" inputMode="url" />
        <span className="mt-1 block text-xs font-normal text-muted-foreground">Leave it empty and we look for your Page from your website. We can only read a Page&apos;s public ads, not your ad account.</span>
      </label>
      <label className="block text-sm font-medium">Your email (we send your report link here)
        <input className={`${field} mt-1.5`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@yourbusiness.com" autoComplete="email" required />
      </label>
      <button className={btn} type="submit" disabled={busy}>{busy ? <><Loader2 className="size-4 animate-spin" aria-hidden />Reading your site…</> : "Get my free audit"}</button>
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <p className="text-xs text-muted-foreground">Free. No card. We send one email with your report link and nothing else.</p>
    </form>
  );
}
