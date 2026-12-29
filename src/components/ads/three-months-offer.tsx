"use client";
import { useEffect, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { AuthCard } from "@/components/testimonials/auth-card";
import { THREE_MONTHS_COPY as C } from "@/lib/ads/three-months";

type Props = { state: "offer" | "added" | "pending"; next: string; onward: string; sessionId?: string | null };
const CTA = "spellbar__cta inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold";
const LINK = "inline-flex min-h-11 w-full items-center justify-center text-base underline underline-offset-4";

/** One yes, one no. The plan is already paid and safe whatever they pick here. */
export function ThreeMonthsOffer({ state, next, onward, sessionId }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Back button out of Stripe can restore this page as it was: never leave it stuck on "Opening".
  useEffect(() => {
    const back = (e: PageTransitionEvent) => { if (e.persisted) setBusy(false); };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);
  async function add() {
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/ads-billing/three-months", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ next, ...(sessionId ? { sessionId } : {}) }) });
      const data: { url?: string; error?: string } = await res.json().catch(() => ({}));
      if (res.ok && data.url) { window.location.assign(data.url); return; }
      setError(data.error ?? "We couldn't open the payment page. Please try again.");
    } catch { setError("We couldn't connect. Check your internet and try again."); }
    setBusy(false);
  }
  if (state !== "offer") {
    return (
      <AuthCard title={state === "added" ? "Your next 3 months are paid" : "Your payment is on its way"} description={state === "added" ? "Now let's get your ads going." : "Your bank is still sending it. We add your 3 months as soon as it lands."} mood={{ form: "classic", expression: "happy", motion: "wave", line: "Thank you!" }}>
        <a href={onward} className={CTA}>Keep going</a>
      </AuthCard>
    );
  }
  return (
    <AuthCard title={C.title} description={<span className="text-base">{C.compare}</span>} mood={{ form: "classic", expression: "happy", motion: "wave", line: "Welcome!" }}>
      <ul className="space-y-3">
        {C.lines.map((l) => <li key={l} className="flex items-start gap-2.5 text-base"><Check aria-hidden className="mt-1 size-4 shrink-0 text-[var(--studio-gold)]" />{l}</li>)}
      </ul>
      <div className="mt-6 space-y-2">
        {error ? <p role="alert" className="text-base">{error}</p> : null}
        <button type="button" disabled={busy} onClick={() => void add()} className={CTA}>{busy ? <><Loader2 aria-hidden className="size-5 animate-spin" />Opening…</> : C.button}</button>
        <a href={onward} className={LINK}>{C.no}</a>
      </div>
      <p className="mt-3 text-center text-sm text-muted-foreground">{C.window}</p>
    </AuthCard>
  );
}
