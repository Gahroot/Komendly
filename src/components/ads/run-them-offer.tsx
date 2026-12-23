"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ShieldCheck } from "lucide-react";
import { BillingActionButton } from "@/app/ads/billing/_components/billing-action-button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { LAUNCH_QUARTER_GUARANTEE } from "@/lib/ads/billing-config";
import { postOfferEvent } from "@/lib/ads/offer-client";
import { AD_DOWNLOADED_EVENT, modalShownForRun, recordModalShown, useShownWhenVisible } from "@/lib/ads/offer-session";
import { adDepartmentOffer, livePriceLine } from "@/lib/ads/offer-value";
import { RUN_THEM_LINES, RUN_THEM_TITLE } from "@/lib/ads/run-them-copy";
import { OZZY_SPEND_LINE } from "@/lib/ads/ozzy-offer";
import type { AdView } from "@/lib/ads/run-types";
import { OfferCountdown, trackOfferView } from "./launch-quarter-card";

const STATE = "run_them";
const usd = (cents: number) => `$${Math.round(cents / 100)}`;


/** The owner's own ads, so the ask is about these and not about software. */
function Fan({ ads }: { ads: AdView[] }) {
  const pics = ads.filter((a) => a.status === "ready" && !a.locked).sort((a, b) => Number(b.pick ?? false) - Number(a.pick ?? false) || a.index - b.index)
    .flatMap((a) => { const p = a.assets.find((s) => s.ratio === "4:5" && s.mime.startsWith("image/")) ?? a.assets.find((s) => s.mime.startsWith("image/")); return p ? [p] : []; }).slice(0, 3);
  if (pics.length < 3) return null;
  return (
    <div className="flex justify-center py-1" aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {pics.map((p, i) => <img key={p.id} src={p.previewUrl} alt="" className={["-mr-5 mt-2 -rotate-6", "z-10", "-ml-5 mt-2 rotate-6"][i] + " aspect-[4/5] w-24 rounded-xl border-2 border-background object-cover shadow-lg"} />)}
    </div>
  );
}

function Offer({ runId, offerOpen, remainingMs, placement }: { runId: string; offerOpen: boolean; remainingMs: number | null; placement: "modal" | "card" }) {
  const plan = adDepartmentOffer(offerOpen);
  return (
    <>
      <ul className="space-y-2 text-sm">
        {RUN_THEM_LINES.map((l) => <li key={l} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />{l}</li>)}
      </ul>
      <div className="space-y-1">
        {plan.firstMonth ? (
          <p><span className="text-3xl font-semibold tracking-tight">{usd(plan.todayCents)}</span> <span className="text-sm">your first month, then {usd(plan.thenCents)}/month</span></p>
        ) : <p className="text-lg font-semibold">{livePriceLine(plan)}</p>}
        <p className="text-sm text-muted-foreground">{plan.name}. Cancel anytime online. {OZZY_SPEND_LINE}</p>
        {plan.firstMonth && <OfferCountdown remainingMs={remainingMs} className="text-primary" />}
      </div>
      <div onClickCapture={() => postOfferEvent("offer_clicked", { placement: "post_download", runId, offer: plan.body.key, pitch: STATE, view: placement })}>
        <BillingActionButton endpoint="/api/ads-billing/checkout" body={{ ...plan.body, placement: "post_download", returnRunId: runId }} label={`Yes, run my ads for ${usd(plan.todayCents)}${plan.firstMonth ? "" : "/month"}`} className="h-12 text-base" />
      </div>
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground"><ShieldCheck className="mt-px size-3.5 shrink-0 text-primary" aria-hidden />{LAUNCH_QUARTER_GUARANTEE}</p>
    </>
  );
}

/**
 * Founder, 23 Dec 2026: people take their free ads and leave, so the moment they have them Ozzy offers to run them, at the
 * first-month price while it is open (server state). Opens once per pack in this browser; `openNow` = they came from the
 * no-login save page and tapped "Yes". The same offer stays on the page as a card.
 */
export function RunThemDialog({ runId, ads, offerOpen, remainingMs, openNow = false }: { runId: string; ads: AdView[]; offerOpen: boolean; remainingMs: number | null; openNow?: boolean }) {
  const [open, setOpen] = useState(false);
  const asked = useRef(false);
  useEffect(() => {
    let timer: number | undefined;
    const show = (wait: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        asked.current = true;
        recordModalShown(runId, STATE);
        setOpen(true);
        trackOfferView("post_download");
        postOfferEvent("offer_modal_shown", { placement: "post_download", runId, state: STATE, firstMonth: offerOpen });
      }, wait);
    };
    const onDownload = (e: Event) => {
      const id = (e as CustomEvent<{ runId?: string }>).detail?.runId;
      if ((!id || id === runId) && !modalShownForRun(runId, STATE)) show(1200); // let the browser start the download first
    };
    if (openNow && !asked.current) show(300);
    window.addEventListener(AD_DOWNLOADED_EVENT, onDownload);
    return () => {
      window.removeEventListener(AD_DOWNLOADED_EVENT, onDownload);
      window.clearTimeout(timer);
    };
  }, [runId, offerOpen, openNow]);
  const close = () => {
    postOfferEvent("offer_dismissed", { placement: "post_download", runId, state: STATE });
    setOpen(false);
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent className="max-h-[95dvh] overflow-y-auto bg-background! p-5 sm:max-w-md sm:p-6" data-testid="run-them-dialog">
        <Fan ads={ads} />
        <div className="space-y-1 pr-6">
          <DialogTitle className="text-xl">{RUN_THEM_TITLE}</DialogTitle>
          <DialogDescription>You&apos;ve got your free ads. They do nothing until they&apos;re running.</DialogDescription>
        </div>
        <Offer runId={runId} offerOpen={offerOpen} remainingMs={remainingMs} placement="modal" />
        <button type="button" onClick={close} className="min-h-11 text-sm text-muted-foreground underline-offset-4 hover:underline focus-visible:outline-2">No thanks, I&apos;ll post them myself</button>
      </DialogContent>
    </Dialog>
  );
}

/** The same offer, on the page: still there after the pop-up is closed. */
export function RunThemCard({ runId, offerOpen, remainingMs }: { runId: string; offerOpen: boolean; remainingMs: number | null }) {
  const ref = useShownWhenVisible<HTMLElement>(true, () => postOfferEvent("upsell_shown", { placement: "post_download", runId, state: STATE, launchOffer: offerOpen }));
  return (
    <section ref={ref} id="run-my-ads" aria-labelledby="run-them-title" data-testid="run-them-card" className="mx-auto w-full max-w-xl space-y-4 rounded-2xl border border-primary bg-primary/5 p-5 sm:p-6">
      <h2 id="run-them-title" className="text-xl font-semibold tracking-tight">{RUN_THEM_TITLE}</h2>
      <Offer runId={runId} offerOpen={offerOpen} remainingMs={remainingMs} placement="card" />
    </section>
  );
}
