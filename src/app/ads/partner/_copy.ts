// The partner page's plain words, in one pure place so a test can check them: the terms and answers come from
// PARTNER_TERMS / the partner's own row (never typed numbers), the blurbs say only what the product does, and nothing
// promises results.
import { formatCents } from "@/lib/ads/billing-format";
import { PARTNER_TERMS } from "@/lib/ads/partner";
import { NO_GUARANTEE_LINE, PUBLIC_OFFER } from "@/lib/ads/public-offer";

export interface PartnerCopyInput { commissionPct: number; commissionMonths: number; demoGiftsPerMonth: number; payoutMethod: string | null; payoutEmail: string | null }

export function partnerBlurbs(link: string) {
  return [
    { t: "Short (social / DM)", b: `Need ads for your business? Komendly makes ${PUBLIC_OFFER.freeAds} Facebook & Instagram ads from your website, free to try: ${link}` },
    { t: "Client email", b: `Hi! A quick idea for your ads. Komendly reads your website and makes Facebook & Instagram ads from your own logo, colors and services. Try it free (no card) here: ${link}` },
    { t: "Newsletter", b: `A tool I recommend: Komendly. Paste your website and get ${PUBLIC_OFFER.freeAds} free Facebook & Instagram ads made from it. Free to try, no card: ${link}` },
  ];
}

/** The real terms, one line each. */
export function partnerTerms(p: PartnerCopyInput): string[] {
  return [
    `You earn ${p.commissionPct}% of every payment from a client you sent, for ${p.commissionMonths} months.`,
    `Each payment counts for you after its ${PARTNER_TERMS.refundWindowDays}-day refund window. If it is refunded first, the commission is cancelled.`,
    `Paid once a month, once you are owed ${formatCents(PARTNER_TERMS.minPayoutCents)}. Smaller amounts roll over.`,
    `${p.demoGiftsPerMonth} free demo packs a month to show clients their own ads.`,
  ];
}

/** Four questions at most. */
export function partnerFaq(p: PartnerCopyInput, fallbackEmail: string): { q: string; a: string }[] {
  const payoutTo = `${p.payoutMethod ?? "PayPal or Wise"} to ${p.payoutEmail ?? fallbackEmail}`;
  return [
    { q: "When do I get paid?", a: `Once a month to ${payoutTo}, when you are owed ${formatCents(PARTNER_TERMS.minPayoutCents)} or more. Each payment first clears the ${PARTNER_TERMS.refundWindowDays}-day refund window.` },
    { q: "Who counts as my client?", a: `Anyone who signs up through your link within ${PARTNER_TERMS.attributionDays} days of clicking it.` },
    { q: "What if a client gets a refund?", a: "The commission for that payment is cancelled and shows as Refunded in your earnings." },
    { q: "Can I promise my clients results?", a: `No. ${NO_GUARANTEE_LINE} Tell them the ads are free to try.` },
  ];
}
