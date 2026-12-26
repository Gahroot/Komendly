"use client";

import { useState } from "react";
import { Check, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { LAUNCH_QUARTER_GUARANTEE } from "@/lib/ads/billing-config";
import { adDepartmentOffer } from "@/lib/ads/offer-value";
import { OZZY_SPEND_LINE } from "@/lib/ads/ozzy-offer";
import { RUN_THEM_LINES, RUN_THEM_TITLE } from "@/lib/ads/run-them-copy";
import { WEEK_TRIAL_BUTTON, WEEK_TRIAL_REMINDER_LINE, WEEK_TRIAL_SUBTITLE, WEEK_TRIAL_TITLE, weekTrialEnds, weekTrialTerms } from "@/lib/ads/week-trial";
import { OfferCountdown } from "./launch-quarter-card";

const usd = (cents: number) => `$${Math.round(cents / 100)}`;

/** The first-month offer on the save page. People here left Facebook's browser and aren't signed in, so it goes straight to Stripe. */
export function SavePageOffer({ token, remainingMs, freeWeek, declined }: { token: string; remainingMs: number; freeWeek: boolean; declined: boolean }) {
  const [saidNo, setSaidNo] = useState(declined);
  const [busy, setBusy] = useState(false);
  const [ends] = useState(() => weekTrialEnds(new Date()));
  const plan = adDepartmentOffer(true);
  const week = freeWeek && saidNo;
  async function pay() {
    setBusy(true);
    try {
      const res = await fetch("/api/ads/save/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, ...(week ? { weekTrial: true } : {}) }) });
      const data: { url?: string; error?: string } = await res.json().catch(() => ({}));
      if (res.ok && data.url) window.location.assign(data.url);
      else toast.error(data.error ?? "Couldn't open checkout. Try again.");
    } catch {
      toast.error("Couldn't open checkout. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-labelledby="run-them" data-testid="save-page-offer" className="mt-10 max-w-xl space-y-4 rounded-2xl border border-primary bg-primary/5 p-5 sm:p-6">
      <div className="space-y-1">
        <h2 id="run-them" className="text-xl font-semibold tracking-tight">{week ? WEEK_TRIAL_TITLE : RUN_THEM_TITLE}</h2>
        {week && <p className="text-sm text-muted-foreground">{WEEK_TRIAL_SUBTITLE}</p>}
      </div>
      <ul className="space-y-2 text-sm">{RUN_THEM_LINES.map((l) => <li key={l} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />{l}</li>)}</ul>
      {week ? (
        <div className="space-y-1">
          <p><span className="text-3xl font-semibold tracking-tight">$0</span> <span className="text-sm">today, card needed</span></p>
          <p className="text-sm">{weekTrialTerms(ends)}</p>
          <p className="text-sm text-muted-foreground">{WEEK_TRIAL_REMINDER_LINE} {OZZY_SPEND_LINE}</p>
        </div>
      ) : (
        <div className="space-y-1">
          <p><span className="text-3xl font-semibold tracking-tight">{usd(plan.todayCents)}</span> <span className="text-sm">your first month, then {usd(plan.thenCents)}/month</span></p>
          <p className="text-sm text-muted-foreground">{plan.name}. Cancel anytime online. {OZZY_SPEND_LINE}</p>
          <OfferCountdown remainingMs={remainingMs} className="text-primary" />
        </div>
      )}
      <Button size="lg" className="h-12 w-full text-base" disabled={busy} onClick={() => void pay()}>{busy ? "Opening…" : week ? WEEK_TRIAL_BUTTON : `Yes, run my ads for ${usd(plan.todayCents)}`}</Button>
      {!week && <p className="flex items-start gap-1.5 text-xs text-muted-foreground"><ShieldCheck className="mt-px size-3.5 shrink-0 text-primary" aria-hidden />{LAUNCH_QUARTER_GUARANTEE}</p>}
      {!week && freeWeek && <button type="button" onClick={() => setSaidNo(true)} className="min-h-11 text-sm text-muted-foreground underline-offset-4 hover:underline focus-visible:outline-2">No thanks, I&apos;ll post them myself</button>}
    </section>
  );
}
