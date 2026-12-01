// The do-it-yourself offer block: Ozzy Ad Department (fresh ads every week + Ozzy Ad Coach; the owner posts them).
// Sibling of team-offer.tsx with the same look: shown wherever TeamOffer is while Growth Autopilot is not for sale
// (AUTOPILOT_SELLING false). Server component. Next to the checkout button: price, renewal, cancel path (auto-renewal
// disclosure). Never promises leads, sales or ROI; never says we launch, run or publish the ads (DESIGN.md: no gradient text).
import Image from "next/image";
import Link from "next/link";
import { Check, ShieldCheck, Wallet } from "lucide-react";
import { PLAN_PRICE_LOCK } from "@/lib/ads/billing-config";
import { checkoutTerms, DIY_PLAN, LAUNCH_PRICE_NOTE, NO_GUARANTEE_LINE, PUBLIC_OFFER } from "@/lib/ads/public-offer";
import { DIY_GETS, DIY_HEADLINE, DIY_HEADLINE_EM, DIY_OBJECTION_STACK, DIY_OWNER_STEPS, DIY_PROCESS, DIY_SUB } from "@/lib/ads/dream-copy";
import { cn } from "@/lib/utils";

export interface DiyOfferProps {
  /** Checkout path for Ozzy Ad Department (signed-out visitors should get a sign-up link that keeps it). */
  startHref: string;
  /** Free ads path (the lead magnet, and the way to the first-month price). */
  freeHref: string;
  /** h1 on the pricing pages, h2 on the homepage. */
  as?: "h1" | "h2";
  className?: string;
}

export function DiyOffer({ startHref, freeHref, as: Heading = "h2", className }: DiyOfferProps) {
  const [before, after] = DIY_HEADLINE.split(DIY_HEADLINE_EM);
  return (
    <section aria-labelledby="diy-offer-title" className={cn("grid gap-8 lg:grid-cols-[1.35fr_1fr] lg:items-start", className)}>
      <div>
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">Do it yourself · you post the ads</p>
        <Heading id="diy-offer-title" className="font-display mt-3 text-balance text-4xl font-medium tracking-[-0.02em] sm:text-5xl">
          {before}<em className="text-[var(--studio-gold)]">{DIY_HEADLINE_EM}</em>{after}
        </Heading>
        <p className="mt-4 max-w-xl text-pretty text-base text-muted-foreground sm:text-lg">{DIY_SUB}</p>
        <p className="mt-3 max-w-xl text-pretty text-sm text-muted-foreground">{DIY_PROCESS}</p>
        <ul className="mt-8 grid gap-3 sm:grid-cols-2" aria-label="What you get">
          {DIY_OBJECTION_STACK.map((o) => (
            <li key={o.worry} className="glass rounded-2xl p-4">
              <p className="flex items-center gap-2 font-medium"><Check aria-hidden className="size-4 shrink-0 text-[var(--studio-gold)]" />{o.worry}</p>
              <p className="mt-1 text-sm text-muted-foreground">{o.answer}</p>
            </li>
          ))}
        </ul>
      </div>

      <div className="glass relative rounded-2xl p-6 ring-2 ring-[var(--studio-gold)] sm:p-7">
        <Image src="/brand/ozzy-adventurer-cool.png" alt="" width={72} height={72} unoptimized className="absolute -top-10 right-5 [image-rendering:pixelated]" />
        <p className="font-display text-xl font-medium">{PUBLIC_OFFER.diyName}</p>
        <p className="text-sm text-muted-foreground">Fresh ads every week and a coach</p>
        <p className="mt-2 flex items-baseline gap-2"><span className="text-4xl font-semibold tabular-nums">{PUBLIC_OFFER.diyPrice}</span><span className="text-sm text-muted-foreground">/ month</span></p>
        <p className="mt-1 text-sm text-[var(--studio-gold)]">{LAUNCH_PRICE_NOTE}</p>
        <p className="mt-1 text-sm text-muted-foreground">{PLAN_PRICE_LOCK}</p>

        <p className="mt-5 text-sm font-medium">What you get</p>
        <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
          {DIY_GETS.map((g) => <li key={g} className="flex gap-2"><Check aria-hidden className="mt-0.5 size-4 shrink-0 text-[var(--studio-gold)]" />{g}</li>)}
        </ul>

        <p className="mt-5 text-sm font-medium">What you do</p>
        <ol className="mt-2 space-y-1.5 text-sm text-muted-foreground">
          {DIY_OWNER_STEPS.map((s, i) => <li key={s} className="flex gap-2"><span className="font-mono text-xs text-[var(--studio-gold)]">{i + 1}</span>{s}</li>)}
        </ol>

        <Link href={freeHref} data-pricing-plan="free" className="spellbar__cta mt-6 inline-flex h-12 w-full items-center justify-center rounded-xl px-6 font-semibold">See your {PUBLIC_OFFER.freeAds} free ads first</Link>
        <p className="mt-2 text-center text-xs text-muted-foreground">No card needed. Like them? Get the first month for {PUBLIC_OFFER.diyFirstMonth}.</p>

        <Link href={startHref} data-pricing-plan={DIY_PLAN.key} data-pricing-interval="month" className="mt-4 inline-flex h-11 w-full items-center justify-center rounded-xl border border-[var(--studio-gold)] px-6 font-semibold text-foreground transition-colors hover:bg-accent">Start {PUBLIC_OFFER.diyName}</Link>
        <p className="mt-2 text-center text-xs text-muted-foreground">{checkoutTerms(DIY_PLAN)}</p>

        <ul className="mt-6 space-y-2 border-t border-border pt-4 text-xs text-muted-foreground">
          <li className="flex gap-2"><Wallet aria-hidden className="mt-0.5 size-3.5 shrink-0 text-[var(--studio-gold)]" />You post the ads yourself. If you boost them, you pay Meta directly.</li>
          <li className="flex gap-2"><ShieldCheck aria-hidden className="mt-0.5 size-3.5 shrink-0 text-[var(--studio-gold)]" />Not happy in your first 30 days? Full refund.</li>
          <li className="flex gap-2"><Check aria-hidden className="mt-0.5 size-3.5 shrink-0 text-[var(--studio-gold)]" />{NO_GUARANTEE_LINE}</li>
        </ul>
      </div>
    </section>
  );
}
