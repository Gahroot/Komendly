// /ads/agency copy: the plain page for people who are not on the Agency plan yet (what "Your clients" is, the real price
// and terms, one button), the short header for Agency customers, and the 3-4 question FAQ. Every line is backed by
// billing-config (Agency price, gift packs, testimonial videos) or by the client board itself (latest pack, approval, a
// weekly batch for several clients). Server components, pure. No promised results; nothing about publishing to Meta.
import Link from "next/link";
import { adsPricingFaq } from "@/components/billing/ads-pricing";
import { PageFaq } from "@/components/ads/page-faq";
import { formatCents } from "@/lib/ads/billing-format";
import { getPlan } from "@/lib/ads/billing-config";
import { planOneLine } from "@/lib/ads/pricing-copy";
import { checkoutTerms, NO_GUARANTEE_LINE } from "@/lib/ads/public-offer";
import { TESTIMONIALS_PER_MONTH } from "@/lib/hub/money-model";

const agency = () => getPlan("agency")!;

/** What the board is, in one paragraph (used by both views). */
export const AGENCY_WHAT = "Your clients keeps every client business in one place. For each one you see the latest ads, whether the client has approved them, and what to do next. You can make a new batch of weekly ads for several clients at once.";

export function agencyFaq(): { q: string; a: string }[] {
  const a = agency();
  return [
    adsPricingFaq({ state: "none" })[0]!,
    { q: "What does the Agency plan include?", a: `Everything in the Ozzy Ad Department, for your client brands, with much more room for ads. Plus ${TESTIMONIALS_PER_MONTH.agency} testimonial videos a month and ${a.giftsPerMonth} gift packs a month to pitch new clients.` },
    { q: "Who posts the ads?", a: "You do. Ozzy makes the ads and you download them in every size, with the text to paste. If a client pays to boost them, they pay Meta directly." },
    { q: "How many leads or sales will my clients get?", a: NO_GUARANTEE_LINE },
  ];
}

/** Not on the Agency plan: what this page is and one button to the plan. */
export function AgencyLocked() {
  const a = agency();
  return (
    <>
      <section aria-labelledby="agency-h" className="glass mx-auto mt-6 max-w-2xl rounded-2xl p-6 ring-2 ring-[var(--studio-gold)] sm:mt-10 sm:p-8">
        <h1 id="agency-h" className="font-display text-balance text-3xl font-medium tracking-[-0.02em] sm:text-4xl">Your clients is part of the Agency plan</h1>
        <p className="mt-3 text-pretty text-base text-muted-foreground">{AGENCY_WHAT}</p>
        <p className="mt-4 flex items-baseline gap-2"><span className="text-4xl font-semibold tabular-nums">{formatCents(a.priceCents)}</span><span className="text-sm text-muted-foreground">/ month</span></p>
        <p className="mt-1 text-sm text-muted-foreground">{planOneLine(a)}</p>
        <Link href="/ads/pricing#all-plans" data-pricing-plan="agency" className="spellbar__cta mt-6 inline-flex h-12 w-full items-center justify-center rounded-xl px-6 text-base font-semibold">See the Agency plan</Link>
        <p className="mt-2 text-center text-xs text-muted-foreground">{checkoutTerms(a)}</p>
      </section>
      <PageFaq items={agencyFaq()} />
    </>
  );
}

/** Agency customers: a plain header with one primary action, above the board. */
export function AgencyHeader() {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 max-w-2xl">
        <h1 className="font-display text-3xl font-medium tracking-[-0.02em] sm:text-4xl">Your clients</h1>
        <p className="mt-2 text-sm text-muted-foreground">{AGENCY_WHAT}</p>
      </div>
      <Link href="/ads/start" className="spellbar__cta inline-flex h-12 shrink-0 items-center justify-center rounded-xl px-6 font-semibold">Add a client</Link>
    </div>
  );
}
