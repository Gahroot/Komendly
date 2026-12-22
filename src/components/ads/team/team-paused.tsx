// /ads/team for anyone who has not hired the done-for-you team while Growth Autopilot is paused for new buyers
// (AUTOPILOT_ON_SALE false): ONE plain card, no price for it, no buy button. The honest alternative is the do-it-yourself
// plan. Customers who already have the team keep their own page (TeamApp). Server component, pure.
import Link from "next/link";
import { AUTOPILOT_ON_SALE, PLAN_PRICE_LOCK } from "@/lib/ads/billing-config";
import { DIY_OUTCOME } from "@/lib/ads/dream-copy";
import { PUBLIC_OFFER } from "@/lib/ads/public-offer";

export type TeamPageView = "app" | "watch" | "pending" | "paused" | "offer";

/**
 * What /ads/team shows: the team's own page once hired; "watch" when the owner isn't on the team plan but approved a no-lead
 * mandate in chat with Ozzy (watch.ts watchesOwnerCampaigns: they must see and be able to stop it); "pending" while a payment
 * is being confirmed; the paused card; or (only when on sale) the offer.
 */
export function teamPageView(i: { hired: boolean; checkoutSuccess: boolean; onSale?: boolean; watching?: boolean }): TeamPageView {
  if (i.hired) return "app";
  if (i.watching) return "watch";
  if (i.checkoutSuccess) return "pending";
  return (i.onSale ?? AUTOPILOT_ON_SALE) ? "offer" : "paused";
}

export function TeamPaused({ onPaidPlan = false }: { onPaidPlan?: boolean }) {
  return (
    <section aria-labelledby="team-paused-h" className="glass mx-auto mt-6 max-w-xl rounded-2xl p-6 text-center ring-2 ring-[var(--studio-gold)] sm:mt-12 sm:p-8">
      <h1 id="team-paused-h" className="font-display text-balance text-3xl font-medium tracking-[-0.02em] sm:text-4xl">Done-for-you is full right now</h1>
      <p className="mt-3 text-pretty text-base text-muted-foreground">We are not taking new done-for-you customers at the moment.</p>
      {onPaidPlan ? (
        <>
          <p className="mt-3 text-pretty text-base text-muted-foreground">You already have a plan. Your ads, your credits and your billing are in one place.</p>
          <Link href="/ads/billing" className="spellbar__cta mt-6 inline-flex h-12 w-full items-center justify-center rounded-xl px-6 font-semibold">Go to my plan</Link>
        </>
      ) : (
        <>
          <p className="mt-3 text-pretty text-base text-muted-foreground">{DIY_OUTCOME}</p>
          <p className="mt-3 text-sm text-muted-foreground">{PUBLIC_OFFER.diyName} is {PUBLIC_OFFER.diyPrice}/month. {PLAN_PRICE_LOCK}</p>
          <Link href="/ads/pricing" className="spellbar__cta mt-6 inline-flex h-12 w-full items-center justify-center rounded-xl px-6 font-semibold">Do it yourself with the Ozzy Ad Department</Link>
        </>
      )}
    </section>
  );
}
