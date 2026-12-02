"use client";
import { Check, Loader2, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ADS_TOPUPS, PLAN_USAGE_NOTE, getPlan, usageMeter, LAUNCH_QUARTER, LAUNCH_QUARTER_GUARANTEE, offerFirstPaymentCents, PLANS_FOR_SALE, planUsageLine } from "@/lib/ads/billing-config";
import { LQ_STUDIO_LINE } from "@/lib/studio/bridge";
import { STUDIO_LAUNCH_OFFER } from "@/lib/hub/money-model";
import type { StudioAccountView } from "@/lib/studio/thread";
import { useShopifyBilling } from "@/components/shopify/billing-context";
import { startCheckout } from "./api";

/** Shopify-billed account: plans are chosen in the Shopify admin, never here (Shopify App Store rule 1.2.1). */
function ShopifyPlanNote({ adminUrl, onClose }: { adminUrl: string; onClose?: () => void }) {
  return (
    <section className="studio-rise rounded-2xl border border-white/12 bg-[oklch(0.18_0.07_295/0.92)] p-4 sm:p-5" aria-label="Plans">
      <h3 className="font-display text-xl text-[oklch(0.97_0.03_80)]">Your plan is handled by Shopify</h3>
      <p className="mt-1 text-sm text-[oklch(0.84_0.03_80)]">Open Komendly in your Shopify admin to see or change your plan.</p>
      <div className="mt-3 flex items-center gap-4">
        <a href={adminUrl} target="_blank" rel="noopener noreferrer" data-shopify-billing className="studio-chip h-10 justify-center">Open my plans in Shopify</a>
        {onClose && <button type="button" onClick={onClose} className="text-xs text-[oklch(0.8_0.03_290)] underline underline-offset-4">Close</button>}
      </div>
    </section>
  );
}

function useCountdown(endsAt: string | null): string | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!endsAt) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [endsAt]);
  if (!endsAt) return null;
  const left = Math.max(0, new Date(endsAt).getTime() - now);
  const h = Math.floor(left / 3_600_000);
  const m = Math.floor((left % 3_600_000) / 60_000);
  const s = Math.floor((left % 60_000) / 1000);
  return `${h}h ${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`;
}

function CheckoutButton({ body, label, primary, studioId }: { body: Record<string, unknown>; label: string; primary?: boolean; studioId?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const err = await startCheckout(body, { studioId });
        if (err) {
          toast.error(err);
          setBusy(false);
        }
      }}
      className={primary ? "spellbar__cta inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold" : "studio-chip h-10 w-full justify-center"}
    >
      {busy && <Loader2 className="size-4 animate-spin" />} {label}
    </button>
  );
}

/** The trial's Launch Quarter, shown in Studio INSTEAD of the Studio launch offer while its window is open (one offer at a time). */
export function LaunchQuarterStudioCard({ endsAt, placement, studioId }: { endsAt: string | null; placement: string; studioId?: string }) {
  const left = useCountdown(endsAt);
  const shopify = useShopifyBilling();
  if (shopify) return <ShopifyPlanNote adminUrl={shopify.adminUrl} />;
  const plan = getPlan(LAUNCH_QUARTER.plan);
  const today = `$${(offerFirstPaymentCents(LAUNCH_QUARTER) / 100).toFixed(0)}`;
  const lines = [
    PLAN_USAGE_NOTE,
    "6 fresh ads every Monday, made for you",
    "Ozzy Ad Coach: he tells you what's working",
    LAUNCH_QUARTER_GUARANTEE,
  ];
  return (
    <section className="studio-rise pixel-frame relative overflow-hidden bg-[linear-gradient(160deg,oklch(0.3_0.12_295),oklch(0.22_0.09_300)_60%,oklch(0.3_0.1_40))] p-5" aria-label={LAUNCH_QUARTER.name}>
      <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[var(--studio-gold)]">{plan?.name ?? LAUNCH_QUARTER.name}{left ? <> · launch price ends in <span className="tabular-nums">{left}</span></> : null}</p>
      <h3 className="mt-2 font-display text-2xl text-[oklch(0.97_0.03_80)]">Your AI ad department, Studio included</h3>
      <p className="mt-1 text-sm text-[oklch(0.86_0.03_80)]">
        First month {today}, then ${(LAUNCH_QUARTER.priceCents / 100).toFixed(0)}/month · cancel anytime
      </p>
      <ul className="mt-3 space-y-1.5 text-sm text-[oklch(0.93_0.03_80)]">
        {lines.map((s) => (
          <li key={s} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-[var(--studio-gold)]" aria-hidden />{s}</li>
        ))}
      </ul>
      <div className="mt-4 max-w-xs">
        <CheckoutButton primary studioId={studioId} label={`Start for ${today}`} body={{ kind: "offer", key: LAUNCH_QUARTER.key, placement }} />
      </div>
    </section>
  );
}

/** Ozzy's 72h Studio launch offer (server-truth window from AdsWorkspace.studioOfferReadyAt). */
export function LaunchOfferCard({ account, placement, studioId }: { account: StudioAccountView; placement: string; studioId?: string }) {
  const left = useCountdown(account.offer.endsAt);
  const shopify = useShopifyBilling();
  const growth = getPlan(STUDIO_LAUNCH_OFFER.plan);
  if (shopify) return <ShopifyPlanNote adminUrl={shopify.adminUrl} />;
  if (account.launchQuarter?.open) return <LaunchQuarterStudioCard endsAt={account.launchQuarter.endsAt} placement={placement} studioId={studioId} />;
  if (!account.offer.open || !growth) return null;
  return (
    <section className="studio-rise pixel-frame relative overflow-hidden bg-[linear-gradient(160deg,oklch(0.3_0.12_295),oklch(0.22_0.09_300)_60%,oklch(0.3_0.1_40))] p-5" aria-label={STUDIO_LAUNCH_OFFER.name}>
      <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[var(--studio-gold)]">{STUDIO_LAUNCH_OFFER.name} · ends in <span className="tabular-nums">{left}</span></p>
      <h3 className="mt-2 font-display text-2xl text-[oklch(0.97_0.03_80)]">{STUDIO_LAUNCH_OFFER.headline}</h3>
      <p className="mt-1 text-sm text-[oklch(0.86_0.03_80)]">
        {growth.name} · first month ${(offerFirstPaymentCents(LAUNCH_QUARTER) / 100).toFixed(0)}, then ${(growth.priceCents / 100).toFixed(0)}/month
      </p>
      <ul className="mt-3 space-y-1.5 text-sm text-[oklch(0.93_0.03_80)]">
        {STUDIO_LAUNCH_OFFER.stack.map((s) => (
          <li key={s} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0 text-[var(--studio-gold)]" aria-hidden />{s}</li>
        ))}
      </ul>
      <div className="mt-4 max-w-xs">
        <CheckoutButton primary studioId={studioId} label="Keep Ozzy on my team" body={{ kind: "plan", key: STUDIO_LAUNCH_OFFER.plan, offer: STUDIO_LAUNCH_OFFER.key, placement }} />
      </div>
    </section>
  );
}

/** 402 paywall: the launch offer if its window is open, else plans for sale (Starter, Ozzy Ad Department recommended) + a top-up. */
export function PaywallCard({ account, neededCredits, onClose, studioId }: { account: StudioAccountView; neededCredits: number; onClose: () => void; studioId?: string }) {
  const shopify = useShopifyBilling();
  if (shopify) return <ShopifyPlanNote adminUrl={shopify.adminUrl} onClose={onClose} />;
  if (account.offer.open || account.launchQuarter?.open) {
    return (
      <div className="space-y-2">
        <LaunchOfferCard account={account} placement="studio_paywall" studioId={studioId} />
        <button type="button" onClick={onClose} className="text-xs text-[oklch(0.8_0.03_290)] underline underline-offset-4">Not now</button>
      </div>
    );
  }
  const plans = PLANS_FOR_SALE.filter((p) => p.key !== "agency");
  const topup = ADS_TOPUPS.find((t) => t.key === "topup_10");
  return (
    <section className="studio-rise rounded-2xl border border-white/12 bg-[oklch(0.18_0.07_295/0.92)] p-4 sm:p-5" aria-label="Get credits">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-display text-xl text-[oklch(0.97_0.03_80)]">This one needs {neededCredits} credit{neededCredits === 1 ? "" : "s"}</h3>
          <p className="mt-1 text-sm text-[oklch(0.84_0.03_80)]">
            {usageMeter(account.plan, account.balance) ? "You've used this month's plan usage. A top-up keeps Ozzy going until it resets." : <>You have {account.balance} credit{account.balance === 1 ? "" : "s"}. A new video is 5 credits (8 over 30s); 3 revisions are included.</>}
          </p>
        </div>
        <button type="button" onClick={onClose} className="text-xs text-[oklch(0.8_0.03_290)] underline underline-offset-4">Close</button>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {plans.map((p) => {
          const rec = Boolean(p.recommended);
          return (
            <div key={p.key} className={`relative flex flex-col rounded-xl border p-3 ${rec ? "border-[var(--studio-gold)] bg-[oklch(0.25_0.09_295/0.9)]" : "border-white/10 bg-black/20"}`}>
              {rec && <span className="absolute -top-2.5 left-3 inline-flex items-center gap-1 rounded-full bg-[var(--studio-gold)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#2a0f10]"><Sparkles className="size-3" />Recommended</span>}
              <p className="text-sm font-semibold text-[oklch(0.97_0.03_80)]">{p.name}</p>
              <p className="font-display text-2xl text-[oklch(0.97_0.03_80)]">${(p.priceCents / 100).toFixed(0)}<span className="text-sm text-[oklch(0.8_0.03_290)]">/mo</span></p>
              <p className="mb-3 text-xs text-[oklch(0.84_0.03_80)]">{p.usageMultiple ? `${planUsageLine(p)} · 6 fresh ads every Monday` : `${p.monthlyCredits} credits · about ${Math.floor(p.monthlyCredits / 5)} videos · own footage up to 90s`}</p>
              <div className="mt-auto"><CheckoutButton primary={rec} studioId={studioId} label={`Choose ${p.name}`} body={{ kind: "plan", key: p.key, placement: "studio_paywall" }} /></div>
            </div>
          );
        })}
      </div>
      {topup && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-white/15 p-3 text-sm text-[oklch(0.88_0.03_80)]">
          <span>Just this once? {topup.name} for ${(topup.priceCents / 100).toFixed(0)}, never expire.</span>
          <div className="w-40"><CheckoutButton studioId={studioId} label="Top up" body={{ kind: "topup", key: topup.key, placement: "studio_paywall" }} /></div>
        </div>
      )}
    </section>
  );
}
