"use client";

import { Coins } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { useAdsWorkspace } from "@/hooks/useAdsWorkspace";
import { UsageBar } from "@/components/ads/usage-bar";
import { usageMeter } from "@/lib/ads/billing-config";
import { freeTrialAdsFor, REFERRED_FREE_TRIAL_ADS } from "@/lib/ads/bonus-access";
import { planLabel } from "@/lib/ads/home-model";
import { accountPlanChip } from "@/lib/ads/billing-view";
import type { WorkspaceView } from "@/lib/ads/run-types";

/** The credit balance in one place: used by the home row and the account menu (same numbers, same words). */
export function CreditsReadout({ data, compact = false }: { data: WorkspaceView; compact?: boolean }) {
  return (
    <>
      {data.unlimitedUntil ? <p className="text-base font-semibold">Unlimited until {new Date(data.unlimitedUntil).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}</p> : usageMeter(data.plan, data.balance) ? <UsageBar plan={data.plan} balance={data.balance} /> : compact ? (
        <p className="text-sm"><span className="text-base font-semibold tabular-nums">{data.balance}</span> {data.balance === 1 ? "credit" : "credits"}</p>
      ) : <>
        <p className="text-2xl font-semibold tabular-nums">{data.balance}</p>
        <p className="text-xs text-muted-foreground">credits · 1 credit makes 1 ad</p>
      </>}
      {data.expiring.map((e) => (
        <p key={e.expiresAt} className="text-xs font-medium text-[var(--studio-gold,currentColor)]">{e.credits} referral credits expire {new Date(e.expiresAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</p>
      ))}
    </>
  );
}

/** One quiet row on the home: your credits and your plan. No upgrade button here (the Ozzy Ad Department card holds the one path). */
export function AdsAccountCard() {
  const { data, error } = useAdsWorkspace();
  // Fixed height in every state, so the page does not jump when the numbers arrive.
  const box = "flex min-h-[76px] items-center gap-3 rounded-2xl border bg-card px-4 py-3";
  if (error) return <div className={`${box} text-sm text-muted-foreground`} role="status">Couldn&apos;t load your credits. Refresh to try again.</div>;
  if (!data) return <Skeleton className="h-[76px] rounded-2xl" />;
  return (
    <section aria-label="Your credits" className={box}>
      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Coins className="size-5" aria-hidden /></div>
      <div className="min-w-0 flex-1">
        <CreditsReadout data={data} />
        {!data.isPaid && data.trialAvailable && <p className="mt-1 text-sm text-muted-foreground">Your free pack is ready: {freeTrialAdsFor(data.trialStatic >= REFERRED_FREE_TRIAL_ADS)} free ads for one website.</p>}
      </div>
      <span className="shrink-0 rounded-full border px-2.5 py-1 text-xs text-muted-foreground">{accountPlanChip({ planLabel: planLabel(data.plan, data.isPaid), isPaid: data.isPaid, packUnlocked: data.packUnlocked, editPassUntil: data.editPassUntil })}</span>
    </section>
  );
}
