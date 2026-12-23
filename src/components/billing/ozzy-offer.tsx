// "Ozzy runs your ads" plans block (founder decision 21 Dec 2026), used on the homepage and both pricing pages.
// Growth Autopilot (done for you, founding price) comes FIRST as the anchor while it is on sale; Ozzy Ad Department is the
// recommended pick with the ONE gold button. The first-month price is shown as available only when this viewer can really
// buy it (FirstMonthView, the rule the checkout enforces); otherwise the real monthly price and the first-month price only
// as the honest condition. Every price comes from PUBLIC_OFFER / billing-config. Next to every pay button: price, renewal, cancel path, ad spend. Never promises leads, sales or ROI.
// No server-only imports: /pricing renders it inside a client component.
import Link from "next/link";
import { Check, Lock, ShieldCheck, Wallet } from "lucide-react";
import { ADS_GUARANTEE, AUTOPILOT_FULL_MESSAGE, AUTOPILOT_PRICE_LOCK, LAUNCH_QUARTER, PLAN_PRICE_LOCK } from "@/lib/ads/billing-config";
import { launchOfferTerms, type FirstMonthView } from "@/lib/ads/plan-checkout";
import { planOneLine, SECURE_PAYMENT_LINE } from "@/lib/ads/pricing-copy";
import { AUTOPILOT_SELLING, checkoutTerms, DIY_PLAN, FOUNDING_SPOTS_LINE, HERO_PLAN, NO_GUARANTEE_LINE, PUBLIC_OFFER } from "@/lib/ads/public-offer";
import { OZZY_DEPT_ONE_LINE, OZZY_OK_LINE, OZZY_SPEND_LINE } from "@/lib/ads/ozzy-offer";
import { cn } from "@/lib/utils";

const FIRST_MONTH_ENDS_FMT = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });

/** "Thu, Dec 3, 4:12 PM PT": the first-month deadline in one fixed zone so every viewer reads the same time. */
export function firstMonthEndsLabel(expiresAt: Date): string {
  return `${FIRST_MONTH_ENDS_FMT.format(expiresAt)} PT`;
}

export interface OzzyOfferProps {
  /** Checkout path for Ozzy Ad Department (signed-out visitors get a sign-up link that keeps it). */
  deptHref: string;
  /** Checkout path for Growth Autopilot (same rule). */
  autopilotHref: string;
  /** The free ads (step 1, and the way to the first-month price). */
  freeHref: string;
  /** What this viewer may be told about the first-month price. */
  firstMonth: FirstMonthView;
  /** Already on a paid plan: the gold button opens Billing and nothing about the first-month price is shown. */
  onPlan?: boolean;
  /** Growth Autopilot founding spots left (0 = the waitlist line instead of its button; null = unknown). */
  spotsLeft?: number | null;
  /** Before the free ads are made, the gold button is the free ads and the plan is the text link (homepage). */
  freeFirst?: boolean;
  /** Heading level of the two plan names. */
  as?: "h2" | "h3";
  className?: string;
}

const GOLD_BTN = "spellbar__cta mt-5 inline-flex h-12 w-full items-center justify-center rounded-xl px-6 text-base font-semibold";
const TEXT_LINK = "inline-flex min-h-11 items-center text-[var(--studio-gold)] underline underline-offset-4";

export function OzzyOffer({ deptHref, autopilotHref, freeHref, firstMonth, onPlan = false, spotsLeft = null, freeFirst = false, as: Heading = "h2", className }: OzzyOfferProps) {
  const state = onPlan ? "none" : firstMonth.state;
  const open = state === "open";
  const free = freeFirst && state === "after_free_ads";
  const full = spotsLeft !== null && spotsLeft <= 0;
  return (
    <div className={cn(AUTOPILOT_SELLING ? "grid gap-4 md:grid-cols-2 md:items-start" : "mx-auto max-w-xl", className)}>
      {AUTOPILOT_SELLING ? (
        <section aria-labelledby="anchor-card-h" className="glass rounded-2xl p-5 sm:p-6" data-plan-role="anchor">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground">Done for you · founding offer</p>
          <Heading id="anchor-card-h" className="font-display mt-2 text-xl font-medium">{PUBLIC_OFFER.heroPlanName}</Heading>
          <p className="mt-2 flex items-baseline gap-2"><span className="text-3xl font-semibold tabular-nums">{PUBLIC_OFFER.heroPrice}</span><span className="text-sm text-muted-foreground">/ month founding price</span></p>
          <p className="mt-1 text-sm text-muted-foreground">Regular price <s className="tabular-nums">{PUBLIC_OFFER.heroRegularPrice}</s>/month. {AUTOPILOT_PRICE_LOCK}</p>
          <p className="mt-3 text-sm text-muted-foreground">{planOneLine(HERO_PLAN)}</p>
          <p className="mt-2 text-sm text-[var(--studio-gold)]">{FOUNDING_SPOTS_LINE}{spotsLeft !== null && !full ? ` ${spotsLeft} left.` : ""}</p>
          {full ? (
            <p role="status" className="mt-4 rounded-xl border border-border px-4 py-3 text-center text-sm font-medium">{AUTOPILOT_FULL_MESSAGE}</p>
          ) : (
            <>
              <Link href={autopilotHref} data-pricing-plan={HERO_PLAN.key} data-pricing-interval="month" className="mt-4 inline-flex h-11 w-full items-center justify-center rounded-xl border border-border px-5 text-sm font-semibold text-foreground transition-colors hover:bg-accent">Claim a founding spot</Link>
              <p className="mt-2 text-center text-xs text-muted-foreground">{checkoutTerms(HERO_PLAN)}</p>
            </>
          )}
        </section>
      ) : null}

      <section aria-labelledby="price-card-h" data-plan-role="recommended" data-first-month={onPlan ? "on_plan" : state} className="glass relative rounded-2xl p-5 ring-2 ring-[var(--studio-gold)] sm:p-6">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">{AUTOPILOT_SELLING ? "Recommended" : "The main plan"}</p>
        <Heading id="price-card-h" className="font-display mt-2 text-2xl font-medium">{PUBLIC_OFFER.diyName}</Heading>
        <p className="mt-1 text-sm text-muted-foreground">{OZZY_DEPT_ONE_LINE}</p>
        {open ? (
          <>
            <p className="mt-3 flex items-baseline gap-2"><span className="text-5xl font-semibold tabular-nums">{PUBLIC_OFFER.diyFirstMonth}</span><span className="text-base text-muted-foreground">your first month</span></p>
            <p className="mt-1 text-sm text-muted-foreground">Then {PUBLIC_OFFER.diyPrice}/month. {PLAN_PRICE_LOCK}</p>
            {firstMonth.state === "open" && firstMonth.expiresAt ? <p className="mt-2 text-sm font-medium text-[var(--studio-gold)]">Your {PUBLIC_OFFER.diyFirstMonth} first month ends {firstMonthEndsLabel(firstMonth.expiresAt)}.</p> : null}
          </>
        ) : (
          <>
            <p className="mt-3 flex items-baseline gap-2"><span className="text-5xl font-semibold tabular-nums">{PUBLIC_OFFER.diyPrice}</span><span className="text-base text-muted-foreground">/ month</span></p>
            <p className="mt-1 text-sm text-muted-foreground">{PLAN_PRICE_LOCK}</p>
            {state === "after_free_ads" ? <p className="mt-2 text-sm text-[var(--studio-gold)]">Make your {PUBLIC_OFFER.freeAds} free ads first. Start within {PUBLIC_OFFER.launchWindowHours} hours of getting them and your first month is {PUBLIC_OFFER.diyFirstMonth}.</p> : null}
          </>
        )}

        {onPlan ? (
          <Link href="/ads/billing" data-pricing-plan={DIY_PLAN.key} className={GOLD_BTN}>Manage your plan</Link>
        ) : free ? (
          <>
            <Link href={freeHref} data-pricing-plan="free" className={GOLD_BTN}>Get my {PUBLIC_OFFER.freeAds} free ads first</Link>
            <p className="mt-2 text-center text-xs text-muted-foreground">No card needed.</p>
            <p className="mt-2 text-center text-sm"><Link href={deptHref} data-pricing-plan={DIY_PLAN.key} data-pricing-interval="month" className={TEXT_LINK}>Or start {PUBLIC_OFFER.diyName} now: {PUBLIC_OFFER.diyPrice}/month</Link></p>
            <p className="text-center text-xs text-muted-foreground">{checkoutTerms(DIY_PLAN)}</p>
          </>
        ) : (
          <>
            <Link href={deptHref} data-pricing-plan={DIY_PLAN.key} data-pricing-interval="month" data-pricing-offer={open ? LAUNCH_QUARTER.key : undefined} className={GOLD_BTN}>{open ? `Start for ${PUBLIC_OFFER.diyFirstMonth}` : `Start ${PUBLIC_OFFER.diyName}`}</Link>
            <p className="mt-2 text-center text-xs text-muted-foreground">{open ? launchOfferTerms(LAUNCH_QUARTER) : checkoutTerms(DIY_PLAN)}</p>
            {!open ? <p className="mt-2 text-center text-sm"><Link href={freeHref} data-pricing-plan="free" className={TEXT_LINK}>Not sure yet? See your {PUBLIC_OFFER.freeAds} free ads first</Link></p> : null}
          </>
        )}
        {onPlan ? null : <p className="mt-1 flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground"><Lock aria-hidden className="size-3.5 shrink-0" />{SECURE_PAYMENT_LINE}</p>}

        <ul className="mt-5 space-y-2 border-t border-border pt-4 text-sm">
          <li className="flex gap-2"><Wallet aria-hidden className="mt-0.5 size-4 shrink-0 text-[var(--studio-gold)]" />{OZZY_SPEND_LINE}</li>
          <li className="flex gap-2"><Check aria-hidden className="mt-0.5 size-4 shrink-0 text-[var(--studio-gold)]" />{OZZY_OK_LINE}</li>
          <li className="flex gap-2"><ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-[var(--studio-gold)]" />{ADS_GUARANTEE}</li>
          <li className="flex gap-2 text-xs text-muted-foreground"><Check aria-hidden className="mt-0.5 size-3.5 shrink-0 text-[var(--studio-gold)]" />{NO_GUARANTEE_LINE}</li>
        </ul>
      </section>
    </div>
  );
}
