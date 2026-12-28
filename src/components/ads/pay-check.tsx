"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { AuthCard } from "@/components/testimonials/auth-card";
import { LAUNCH_QUARTER } from "@/lib/ads/billing-config";
import { CHECK_PLACEMENT } from "@/lib/ads/ozzy-check";
import { FREE_TRIAL_ADS } from "@/lib/ads/bonus-access";
import { WEEK_TRIAL_BUTTON, WEEK_TRIAL_FIRST, WEEK_TRIAL_REMINDER_LINE, WEEK_TRIAL_SUBTITLE, WEEK_TRIAL_TITLE, weekTrialEnds, weekTrialTerms } from "@/lib/ads/week-trial";

/** Opens Stripe by itself the first time. After a no: 7 free days with a card, then the first-month price again, then the free ads. */
export function PayCheck({ site, freeAdsHref, stopped, freeWeek }: { site: string; freeAdsHref: string; stopped: boolean; freeWeek: boolean }) {
  const [busy, setBusy] = useState(!stopped);
  const [error, setError] = useState<string | null>(null);
  const [ends] = useState(() => weekTrialEnds(new Date()));
  const started = useRef(false);
  const pay = useCallback(async (weekTrial: boolean) => {
    setBusy(true); setError(null);
    try {
      const res = await fetch("/api/ads-billing/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "offer", key: LAUNCH_QUARTER.key, placement: CHECK_PLACEMENT, returnSite: site, ...(weekTrial ? { weekTrial: true } : {}) }) });
      const data: { url?: string; error?: string } = await res.json().catch(() => ({}));
      if (res.ok && data.url) { window.location.assign(data.url); return; }
      setError(data.error ?? "We couldn't open the payment page. Please try again.");
    } catch { setError("We couldn't connect. Check your internet and try again."); }
    setBusy(false);
  }, [site]);
  useEffect(() => {
    if (stopped || started.current) return;
    started.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- they already pressed "Yes" on the page before this one
    void pay(false);
  }, [stopped, pay]);
  // Back button out of Stripe can restore this page as it was: never leave it stuck on "Opening".
  useEffect(() => {
    const back = (e: PageTransitionEvent) => { if (e.persisted) setBusy(false); };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);
  const week = stopped && freeWeek;
  const CTA = "spellbar__cta inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold";
  const LINK = "inline-flex min-h-11 w-full items-center justify-center text-base underline underline-offset-4";
  return (
    <AuthCard title={week ? WEEK_TRIAL_TITLE : stopped ? "No payment was made" : busy ? "Opening the payment page" : "One more try"} description={week ? WEEK_TRIAL_SUBTITLE : stopped ? "You can still start with Ozzy, or see your free ads first." : `${WEEK_TRIAL_FIRST} for your first month. You pay on Stripe's secure page.`} mood={{ form: "classic", expression: "happy", motion: "wave", line: week ? "Try me first?" : "Let's go!" }}>
      <div className="space-y-4">
        {week ? <p className="text-base">{weekTrialTerms(ends)} {WEEK_TRIAL_REMINDER_LINE}</p> : null}
        {error ? <p role="alert" className="text-base">{error}</p> : null}
        <button type="button" disabled={busy} onClick={() => void pay(week)} className={CTA}>{busy ? <><Loader2 aria-hidden className="size-5 animate-spin" />Opening…</> : week ? WEEK_TRIAL_BUTTON : `Start for ${WEEK_TRIAL_FIRST}`}</button>
        {week ? <button type="button" disabled={busy} onClick={() => void pay(false)} className={LINK}>Pay {WEEK_TRIAL_FIRST} today instead</button> : null}
        {stopped || error ? <a href={freeAdsHref} className={LINK}>Just make my {FREE_TRIAL_ADS} free ads</a> : null}
      </div>
    </AuthCard>
  );
}
