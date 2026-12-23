// /ads/pricing and /pricing: "Ozzy makes and runs your business's ads" (founder decision 23 Dec 2026). A short
// heading, Max's video, the three steps, then the plans: Growth Autopilot first as the anchor (while on sale), Ozzy Ad
// Department as the recommended pick with the ONE gold button (OzzyOffer). Then a plain "What you get", "All plans" as a
// compact secondary list (Starter, Agency, one-time packs, monthly/yearly toggle) and ONE FAQ with cancel/refund first.
// The $97 first month is shown only when THIS viewer can really buy it (FirstMonthView, from firstMonthForViewer);
// otherwise just the real $197/month price. No server-only imports: /pricing renders it inside a client component.
import { FilmShowcase } from "@/components/ozzy-films/film-showcase";
import { films } from "@/lib/ozzy-films";
import Link from "next/link";
import { Check } from "lucide-react";
import { ADS_GUARANTEE, ADS_GUARANTEE_WHY, ADS_TOPUPS, ANNUAL_MONTHS, ANNUAL_MONTHS_PAID, annualPriceCents, getPlan, PLAN_PRICE_LOCK, type AdsPlanKey } from "@/lib/ads/billing-config";
import { formatCents } from "@/lib/ads/billing-format";
import { BFCM_DEADLINE_LINE } from "@/lib/ads/bfcm";
import { ProofCard } from "@/components/proof/proof-card";
import { OzzyOffer } from "@/components/billing/ozzy-offer";
import { OzzySteps } from "@/components/billing/ozzy-steps";
import { DEPT_GETS, planOneLine } from "@/lib/ads/pricing-copy";
import type { FirstMonthView } from "@/lib/ads/plan-checkout";
import { DIY_PLAN, HERO_PLAN, NO_GUARANTEE_LINE, PUBLIC_OFFER } from "@/lib/ads/public-offer";
import { OZZY_HEADLINE, OZZY_HEADLINE_EM, OZZY_OK_LINE, OZZY_SPEND_LINE } from "@/lib/ads/ozzy-offer";
import { STUDIO_PRICE } from "@/lib/studio/contracts";
import { cn } from "@/lib/utils";

export { firstMonthEndsLabel } from "@/components/billing/ozzy-offer";

export interface AdsPricingProps {
  yearly: boolean;
  /** Page path for the monthly/yearly toggle links. */
  basePath: string;
  /** Where a plan button goes (plan key) and "Buy a pack" goes (no key). */
  planHref: (plan?: AdsPlanKey, yearly?: boolean) => string;
  /** The free-ads link (10 free ads from your website). */
  freeHref: string;
  /** What this viewer may be told about the $97 first month. */
  firstMonth: FirstMonthView;
  /** Already on a paid plan: the primary button opens Billing. */
  onPlan?: boolean;
  /** The Cyber Week yearly price for Ozzy Ad Department while the offer runs (to Fri 4 Dec 23:59 PT); undefined otherwise. */
  cyber?: { price: string; twelveMonthly: string; href: string };
}

const LINK_BTN = "inline-flex h-11 items-center justify-center rounded-xl border border-border px-5 text-sm font-semibold text-foreground transition-colors hover:bg-accent";

/** The FAQ, cancel/refund first. The $97 question is only there when the first month is open or can still be earned. */
export function adsPricingFaq(firstMonth: FirstMonthView): { q: string; a: string }[] {
  const starter = getPlan("starter")!;
  const list: { q: string; a: string }[] = [
    { q: "Can I cancel? What about a refund?", a: `Yes, any time, online: open Billing and choose Manage subscription. Your plan runs to the end of the period you paid for. ${ADS_GUARANTEE} ${ADS_GUARANTEE_WHY}` },
    { q: "Who puts the ads on Facebook and Google?", a: `Ozzy does, when you say OK. On ${PUBLIC_OFFER.diyName} he sets the ads you pick up in your own Facebook ad account, and writes Google Search ads for your own Google Ads account. They start paused, and nothing runs until you turn it on. You can also download them in every size and post them yourself.` },
    { q: "Who pays for the ads on Facebook and Google?", a: `${OZZY_SPEND_LINE} Komendly never bills your ad spend.` },
    { q: "What do I get each week?", a: "Every Monday Ozzy makes fresh ads and a short video from your website, steered by what you tell him to push. Send Ozzy Ad Coach your results and he tells you which ads to keep and which to stop." },
  ];
  if (firstMonth.state === "open") list.push({ q: `How does the ${PUBLIC_OFFER.diyFirstMonth} first month work?`, a: `You can have it right now. Start before it ends and your first month is ${PUBLIC_OFFER.diyFirstMonth}. After that it's ${PUBLIC_OFFER.diyPrice}/month. ${PLAN_PRICE_LOCK}` });
  if (firstMonth.state === "after_free_ads") list.push({ q: `How does the ${PUBLIC_OFFER.diyFirstMonth} first month work?`, a: `Make your ${PUBLIC_OFFER.freeAds} free ads first. Start within ${PUBLIC_OFFER.launchWindowHours} hours of getting them and your first month is ${PUBLIC_OFFER.diyFirstMonth}. After that it's ${PUBLIC_OFFER.diyPrice}/month. ${PLAN_PRICE_LOCK}` });
  list.push(
    { q: "How many sales will I get?", a: `${NO_GUARANTEE_LINE} Ozzy Ad Coach tells you which ads to keep and which to stop, so you can judge it yourself.` },
    { q: "Can I edit my ads?", a: "Yes. Editing is included with every plan: change the words, colors, style and photo." },
    { q: "Do the ads have a watermark?", a: "No. Free ads and paid ads have no watermark." },
    { q: `What is Starter?`, a: `Starter (${formatCents(starter.priceCents)}/month) is for a few ads a month: about ${starter.monthlyCredits} ads or ${starter.monthlyCredits / 5} Studio videos. Ozzy Ad Department adds the weekly ads, the coach, the check-up and the 30-day plan, with much more room for your own ads.` },
    { q: "What is a credit?", a: `Credits are how Starter and the packs count your ads. One credit makes one single-size ad. An animated ad uses 5. A new Studio video uses ${STUDIO_PRICE.newShort} (${STUDIO_PRICE.newLong} if longer than ${STUDIO_PRICE.longOverSeconds} seconds) and includes ${STUDIO_PRICE.includedRevisions} revisions. Credits from a pack never expire.` },
  );
  return list;
}

function PlanRow({ name, price, note, sub, href, plan, interval, cta }: { name: string; price: string; note: string; sub: string; href: string; plan: string; interval: "month" | "year"; cta: string }) {
  return (
    <li className="glass flex flex-col gap-3 rounded-2xl p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="flex flex-wrap items-baseline gap-x-2"><span className="font-display text-lg font-medium">{name}</span><span className="font-semibold tabular-nums">{price}</span><span className="text-sm text-muted-foreground">{note}</span></p>
        <p className="mt-1 text-sm text-muted-foreground">{sub}</p>
      </div>
      <Link href={href} data-pricing-plan={plan} data-pricing-interval={interval} className={cn(LINK_BTN, "shrink-0")}>{cta}</Link>
    </li>
  );
}

export function AdsPricing({ yearly, basePath, planHref, freeHref, firstMonth, onPlan = false, cyber }: AdsPricingProps) {
  const starter = getPlan("starter")!;
  const agency = getPlan("agency")!;
  const save = (monthlyCents: number) => formatCents(monthlyCents * (ANNUAL_MONTHS - ANNUAL_MONTHS_PAID));
  const toggle = "rounded-lg px-4 py-2 text-sm font-medium transition-colors";
  const faq = adsPricingFaq(onPlan ? { state: "none" } : firstMonth);
  const [before, after] = OZZY_HEADLINE.split(OZZY_HEADLINE_EM);
  return (
    <main className="mx-auto max-w-3xl px-4 pb-24 pt-10 sm:px-6 sm:pt-16">
      <header className="text-center">
        <h1 className="font-display text-balance text-4xl font-medium tracking-[-0.02em] sm:text-5xl">{before}<em className="text-[var(--studio-gold)]">{OZZY_HEADLINE_EM}</em>{after}</h1>
        <p className="mx-auto mt-3 max-w-md text-pretty text-base text-muted-foreground">Start with {PUBLIC_OFFER.freeAds} free ads, no card. Then let Ozzy keep going. {OZZY_OK_LINE}</p>
      </header>

      <div className="mx-auto mt-8 max-w-2xl"><ProofCard who="max" placement="pricing_above_plans" /></div>

      <OzzySteps className="mt-10" />

      <section aria-labelledby="plans-h" className="mt-10">
        <h2 id="plans-h" className="font-display text-2xl font-medium sm:text-3xl">Plans</h2>
        <OzzyOffer className="mt-4" as="h3" deptHref={onPlan ? "/ads/billing" : planHref(DIY_PLAN.key, false)} autopilotHref={planHref(HERO_PLAN.key, false)} freeHref={freeHref} firstMonth={firstMonth} onPlan={onPlan} />
        <p className="mt-3 text-xs text-muted-foreground">{ADS_GUARANTEE_WHY}</p>
      </section>

      <section aria-labelledby="gets-h" className="mt-10">
        <h2 id="gets-h" className="font-display text-2xl font-medium">What you get with {PUBLIC_OFFER.diyName}</h2>
        <ul className="mt-4 space-y-2.5 text-sm">
          {DEPT_GETS.map((g) => <li key={g} className="flex gap-2"><Check aria-hidden className="mt-0.5 size-4 shrink-0 text-[var(--studio-gold)]" />{g}</li>)}
        </ul>
      </section>

      <section className="mt-14 text-center" aria-labelledby="film-h">
            <h2 id="film-h" className="font-display text-balance text-3xl font-medium tracking-[-0.02em] sm:text-4xl">See Ozzy at work</h2>
            <FilmShowcase className="mt-6" films={films("ozzy-runs-your-ads", "ozzy-approve-changes", "ozzy-google-ads", "ozzy-check-ins")} placement="pricing" />
          </section>

      <section id="all-plans" aria-labelledby="all-plans-h" className="mt-14">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="all-plans-h" className="font-display text-2xl font-medium">All plans</h2>
          <div className="inline-flex rounded-xl border border-border bg-card/60 p-1" role="group" aria-label="Billing interval">
            <Link href={`${basePath}#all-plans`} scroll={false} aria-pressed={!yearly} className={cn(toggle, !yearly ? "bg-[var(--studio-gold)] text-[#2a0f10]" : "text-muted-foreground hover:text-foreground")}>Monthly</Link>
            <Link href={`${basePath}?billing=year#all-plans`} scroll={false} aria-pressed={yearly} className={cn(toggle, yearly ? "bg-[var(--studio-gold)] text-[#2a0f10]" : "text-muted-foreground hover:text-foreground")}>Yearly · 2 months free</Link>
          </div>
        </div>
        <ul className="mt-5 space-y-3" aria-label="Plans">
          {yearly && !onPlan ? (
            cyber ? (
              <PlanRow name={PUBLIC_OFFER.diyName} price={cyber.price} note="/ year" sub={`Cyber Week price. Twelve monthly payments would cost ${cyber.twelveMonthly}. ${BFCM_DEADLINE_LINE}.`} href={cyber.href} plan="ad_department" interval="year" cta="Get the Cyber Week price" />
            ) : (
              <PlanRow name={PUBLIC_OFFER.diyName} price={formatCents(annualPriceCents(DIY_PLAN))} note="/ year" sub={`Pay once, use it for 12 months. You save ${save(DIY_PLAN.priceCents)}.`} href={planHref(DIY_PLAN.key, true)} plan="ad_department" interval="year" cta="Choose yearly" />
            )
          ) : null}
          <PlanRow
            name={starter.name}
            price={yearly ? formatCents(annualPriceCents(starter)) : formatCents(starter.priceCents)}
            note={yearly ? "/ year" : "/ month"}
            sub={`${planOneLine(starter)}${yearly ? ` You save ${save(starter.priceCents)}.` : ""}`}
            href={planHref(starter.key, yearly)} plan="starter" interval={yearly ? "year" : "month"} cta={yearly ? "Choose Starter yearly" : "Choose Starter"}
          />
          <PlanRow
            name={agency.name}
            price={yearly ? formatCents(annualPriceCents(agency)) : formatCents(agency.priceCents)}
            note={yearly ? "/ year" : "/ month"}
            sub={`${planOneLine(agency)}${yearly ? ` You save ${save(agency.priceCents)}.` : ""}`}
            href={planHref(agency.key, yearly)} plan="agency" interval={yearly ? "year" : "month"} cta={yearly ? "Choose Agency yearly" : "Choose Agency"}
          />
          <PlanRow
            name="One-time packs"
            price={ADS_TOPUPS.map((t) => formatCents(t.priceCents)).join(" or ")}
            note="once"
            sub={`${ADS_TOPUPS.map((t) => `${t.credits} ads for ${formatCents(t.priceCents)}`).join(", ")}. No subscription, and they never expire. Animated ads and Studio videos use more.`}
            href={planHref()} plan="topup" interval="month" cta="Buy a pack"
          />
        </ul>
      </section>

      <section aria-labelledby="faq-h" className="mt-14">
        <h2 id="faq-h" className="font-display text-2xl font-medium">Questions</h2>
        <div className="mt-4 space-y-3">
          {faq.map((f) => (
            <details key={f.q} className="glass rounded-2xl p-4">
              <summary className="min-h-11 cursor-pointer py-2 font-medium">{f.q}</summary>
              <p className="mt-2 text-sm text-muted-foreground">{f.a}</p>
            </details>
          ))}
        </div>
      </section>
    </main>
  );
}
