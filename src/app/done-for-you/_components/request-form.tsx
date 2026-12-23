"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowRight, Loader2 } from "lucide-react";
import { MANAGED_BUDGETS } from "@/lib/managed/offer";
import { ManagedRequest } from "@/lib/managed/request";

const field = "mt-1 w-full rounded-2xl border border-border bg-transparent px-4 text-lg outline-none focus-visible:border-[var(--studio-gold)] focus-visible:ring-2 focus-visible:ring-[var(--studio-gold)]";

const INPUTS = [
  { name: "name", label: "Your name", type: "text", autoComplete: "name" },
  { name: "phone", label: "Phone", type: "tel", autoComplete: "tel" },
  { name: "email", label: "Email", type: "email", autoComplete: "email" },
  { name: "website", label: "Website or social page", type: "text", autoComplete: "url" },
] as const;

export function RequestForm() {
  // Until the page is live the button is off: a plain browser submit would put the phone number and email in the URL.
  const ready = useSyncExternalStore(() => () => {}, () => true, () => false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<{ text: string; name?: string } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const done = useRef<HTMLDivElement>(null);
  useEffect(() => { if (sent) done.current?.focus(); }, [sent]);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = ManagedRequest.safeParse(Object.fromEntries(new FormData(e.currentTarget)));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const name = String(issue?.path[0] ?? "");
      setError({ text: issue?.message ?? "Please check the form.", name });
      form.current?.querySelector<HTMLElement>(`[name="${name}"]`)?.focus();
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/done-for-you", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(parsed.data) });
      if (res.ok) return setSent(true);
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      setError({ text: j.error ?? "That didn't send. Please try again." });
    } catch {
      setError({ text: "That didn't send. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <div ref={done} tabIndex={-1} role="status" className="rounded-2xl border border-border p-6 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--studio-gold)]">
        <p className="font-display text-2xl font-medium">Got it. Thank you.</p>
        <p className="mt-2 text-lg text-foreground/85">I&apos;ll look at your business first, then text or email you to set up a call.</p>
      </div>
    );
  }
  const bad = (name: string) => (error?.name === name ? { "aria-invalid": true, "aria-describedby": "dfy-error" } : {});
  return (
    <form ref={form} onSubmit={submit} method="post" noValidate className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        {INPUTS.map((f) => (
          <div key={f.name}>
            <label htmlFor={`dfy-${f.name}`} className="text-base font-semibold">{f.label}</label>
            <input id={`dfy-${f.name}`} name={f.name} type={f.type} autoComplete={f.autoComplete} required className={`${field} h-14`} {...bad(f.name)} />
          </div>
        ))}
      </div>
      <div>
        <label htmlFor="dfy-budget" className="text-base font-semibold">What can you spend on ads each month?</label>
        <select id="dfy-budget" name="budget" defaultValue="" required className={`${field} h-14 [&>option]:bg-background [&>option]:text-foreground`} {...bad("budget")}>
          <option value="" disabled>Pick one</option>
          {MANAGED_BUDGETS.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="dfy-goal" className="text-base font-semibold">What do you want more of?</label>
        <textarea id="dfy-goal" name="goal" rows={4} maxLength={1500} required className={`${field} py-3`} {...bad("goal")} />
      </div>
      <p id="dfy-error" role="alert" className="text-base font-semibold text-[var(--studio-gold)] empty:hidden">{error?.text}</p>
      <button type="submit" disabled={busy || !ready} className="spellbar__cta inline-flex h-14 w-full items-center justify-center gap-2 rounded-2xl px-6 text-lg font-semibold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--studio-gold)]">
        {busy ? <Loader2 aria-hidden className="size-5 animate-spin motion-reduce:animate-none" /> : null}
        {busy ? "Sending" : "Ask Nolan for a call"}
        {!busy && <ArrowRight aria-hidden className="size-5" />}
      </button>
      <p className="text-sm text-foreground/80">I&apos;ll only use this to contact you about running your ads. <Link href="/privacy" className="underline underline-offset-4">Privacy</Link></p>
    </form>
  );
}
