// The do-it-yourself offer block: Ozzy Ad Department (fresh ads every week + Ozzy Ad Coach; the owner posts them).
// Used on the homepage (and anywhere TeamOffer would be while Growth Autopilot is paused). Server component.
// ONE price card, ONE gold button. The $97 first month is shown as available ONLY when this viewer can really buy it
// (FirstMonthView from pricingViewer, the same rule the checkout enforces); everyone else sees the real $197/month and
// the $97 only as the honest condition ("make your free ads first, start within 72 hours"). Next to a pay button: price,
// renewal, cancel path, secure payment, the one guarantee. Never promises leads, sales or ROI (DESIGN.md: no gradient text).
import Image from "next/image";
import Link from "next/link";
import { Check, Lock, ShieldCheck, Wallet } from "lucide-react";
import { ADS_GUARANTEE, LAUNCH_QUARTER, PLAN_PRICE_LOCK } from "@/lib/ads/billing-config";
import { firstMonthEndsLabel } from "@/components/billing/ads-pricing";
import { DIY_HEADLINE, DIY_HEADLINE_EM, DIY_OBJECTION_STACK, DIY_SUB } from "@/lib/ads/dream-copy";
import { launchOfferTerms, type FirstMonthView } from "@/lib/ads/plan-checkout";
import { DEPT_GETS, SECURE_PAYMENT_LINE } from "@/lib/ads/pricing-copy";
import { checkoutTerms, NO_GUARANTEE_LINE, DIY_PLAN, PUBLIC_OFFER } from "@/lib/ads/public-offer";
import { cn } from "@/lib/utils";

export interface DiyOfferProps {
  /** Checkout path for Ozzy Ad Department (signed-out visitors should get a sign-up link that keeps it). */
  startHref: string;
  /** Free ads path (the lead magnet, and the way to the first-month price). */
  freeHref: string;
  /** What this viewer may be told about the first month. Default: signed out / unknown = only the honest condition. */
  firstMonth?: FirstMonthView;
  /** Already on a paid plan: the button opens Billing and nothing about $97 is shown. */
  onPlan?: boolean;
  /** h1 on the pricing pages, h2 on the homepage. */
  as?: "h1" | "h2";
  className?: string;
}

/** The four "worried about…" answers that matter first (generic, stale, posting, stuck): the other four live in the FAQ copy. */
const WORRY_PICKS = [0, 1, 3, 7] as const;

/** The one honest sentence about the first month for someone who has not made their free ads yet. */
export const FIRST_MONTH_CONDITION = `Make your ${PUBLIC_OFFER.freeAds} free ads first: if you start within ${PUBLIC_OFFER.launchWindowHours} hours you pay ${PUBLIC_OFFER.diyFirstMonth} for the first month.`;

const GOLD_BTN = "spellbar__cta mt-6 inline-flex h-12 w-full items-center justify-center rounded-xl px-6 font-semibold";

export function DiyOffer({ startHref, freeHref, firstMonth = { state: "after_free_ads" }, onPlan = false, as: Heading = "h2", className }: DiyOfferProps) {
  const [before, after] = DIY_HEADLINE.split(DIY_HEADLINE_EM);
  const state = onPlan ? "none" : firstMonth.state;
  const open = state === "open";
  const freeFirst = state === "after_free_ads";
  const worries = WORRY_PICKS.map((i) => DIY_OBJECTION_STACK[i]).filter((w): w is (typeof DIY_OBJECTION_STACK)[number] => Boolean(w));
  return (
    <section aria-labelledby="diy-offer-title" data-first-month={onPlan ? "on_plan" : state} className={cn("grid gap-8 lg:grid-cols-[1.35fr_1fr] lg:items-start", className)}>
      <div className="lg:col-start-1 lg:row-start-1">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">For online stores · you post the ads</p>
        <Heading id="diy-offer-title" className="font-display mt-3 text-balance text-4xl font-medium tracking-[-0.02em] sm:text-5xl">
          {before}<em className="text-[var(--studio-gold)]">{DIY_HEADLINE_EM}</em>{after}
        </Heading>
        <p className="mt-4 max-w-xl text-pretty text-base text-muted-foreground sm:text-lg">{DIY_SUB}</p>
      </div>

      <div className="glass relative rounded-2xl p-6 ring-2 ring-[var(--studio-gold)] sm:p-7 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <Image src="/brand/ozzy-adventurer-cool.png" alt="" width={72} height={72} unoptimized className="absolute -top-10 right-5 [image-rendering:pixelated]" />
        <p className="font-display text-xl font-medium">{PUBLIC_OFFER.diyName}</p>
        <p className="text-sm text-muted-foreground">Fresh ads every week and a coach</p>
        {open ? (
          <>
            <p className="mt-2 flex items-baseline gap-2"><span className="text-4xl font-semibold tabular-nums">{PUBLIC_OFFER.diyFirstMonth}</span><span className="text-sm text-muted-foreground">your first month</span></p>
            <p className="mt-1 text-sm text-muted-foreground">Then {PUBLIC_OFFER.diyPrice}/month. {PLAN_PRICE_LOCK}</p>
            {firstMonth.state === "open" && firstMonth.expiresAt ? <p className="mt-1 text-sm font-medium text-[var(--studio-gold)]">Your {PUBLIC_OFFER.diyFirstMonth} first month ends {firstMonthEndsLabel(firstMonth.expiresAt)}.</p> : null}
          </>
        ) : (
          <>
            <p className="mt-2 flex items-baseline gap-2"><span className="text-4xl font-semibold tabular-nums">{PUBLIC_OFFER.diyPrice}</span><span className="text-sm text-muted-foreground">/ month</span></p>
            <p className="mt-1 text-sm text-muted-foreground">{PLAN_PRICE_LOCK}</p>
            {freeFirst ? <p className="mt-1 text-sm text-[var(--studio-gold)]">{FIRST_MONTH_CONDITION}</p> : null}
          </>
        )}

        <p className="mt-5 text-sm font-medium">What you get</p>
        <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
          {DEPT_GETS.map((g) => <li key={g} className="flex gap-2"><Check aria-hidden className="mt-0.5 size-4 shrink-0 text-[var(--studio-gold)]" />{g}</li>)}
        </ul>

        {onPlan ? (
          <Link href="/ads/billing" data-pricing-plan={DIY_PLAN.key} className={GOLD_BTN}>Manage your plan</Link>
        ) : freeFirst ? (
          <>
            <Link href={freeHref} data-pricing-plan="free" className={GOLD_BTN}>See your {PUBLIC_OFFER.freeAds} free ads first</Link>
            <p className="mt-2 text-center text-xs text-muted-foreground">No card needed.</p>
            <p className="mt-3 text-center text-sm"><Link href={startHref} data-pricing-plan={DIY_PLAN.key} data-pricing-interval="month" className="inline-flex min-h-11 items-center text-[var(--studio-gold)] underline underline-offset-4">Or start {PUBLIC_OFFER.diyName} now: {PUBLIC_OFFER.diyPrice}/month</Link></p>
            <p className="text-center text-xs text-muted-foreground">{checkoutTerms(DIY_PLAN)}</p>
          </>
        ) : (
          <>
            <Link href={startHref} data-pricing-plan={DIY_PLAN.key} data-pricing-interval="month" data-pricing-offer={open ? LAUNCH_QUARTER.key : undefined} className={GOLD_BTN}>{open ? `Start for ${PUBLIC_OFFER.diyFirstMonth}` : `Start ${PUBLIC_OFFER.diyName}`}</Link>
            <p className="mt-2 text-center text-xs text-muted-foreground">{open ? launchOfferTerms(LAUNCH_QUARTER) : checkoutTerms(DIY_PLAN)}</p>
            {!open ? <p className="mt-2 text-center text-sm"><Link href={freeHref} data-pricing-plan="free" className="inline-flex min-h-11 items-center text-[var(--studio-gold)] underline underline-offset-4">Not sure yet? See your {PUBLIC_OFFER.freeAds} free ads first</Link></p> : null}
          </>
        )}
        {onPlan ? null : <p className="mt-1 flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground"><Lock aria-hidden className="size-3.5 shrink-0" />{SECURE_PAYMENT_LINE}</p>}

        <ul className="mt-6 space-y-2 border-t border-border pt-4 text-xs text-muted-foreground">
          <li className="flex gap-2"><Wallet aria-hidden className="mt-0.5 size-3.5 shrink-0 text-[var(--studio-gold)]" />You post the ads yourself. If you boost them, you pay Meta directly.</li>
          <li className="flex gap-2"><ShieldCheck aria-hidden className="mt-0.5 size-3.5 shrink-0 text-[var(--studio-gold)]" />{ADS_GUARANTEE}</li>
          <li className="flex gap-2"><Check aria-hidden className="mt-0.5 size-3.5 shrink-0 text-[var(--studio-gold)]" />{NO_GUARANTEE_LINE}</li>
        </ul>
      </div>

      <ul className="grid gap-3 sm:grid-cols-2 lg:col-start-1 lg:row-start-2" aria-label="Common worries">
        {worries.map((o) => (
          <li key={o.worry} className="glass rounded-2xl p-4">
            <p className="flex items-center gap-2 font-medium"><Check aria-hidden className="size-4 shrink-0 text-[var(--studio-gold)]" />{o.worry}</p>
            <p className="mt-1 text-sm text-muted-foreground">{o.answer}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
