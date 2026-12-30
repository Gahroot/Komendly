// "The next 3 months for $397", offered once, right after the $97 first month is paid. Pure rules and words.
// Why: the first 30 days must bring in more than the sign-up cost (Hormozi, $100M Money Models). Server side: three-months-server.ts.
// How it works in Stripe: the $397 is a one-time payment; the buyer's account gets $591 of credit, which pays the next three $197 bills.
import { getPlan, LAUNCH_QUARTER, offerFirstPaymentCents } from "./billing-config";

export const THREE_MONTHS_KEY = "three_months";
/** Checkout metadata.kind. Not "topup": it adds no credits of its own, each renewal grants the plan's credits as usual. */
export const PREPAY_KIND = "prepay";
export const THREE_MONTHS = 3;
export const THREE_MONTHS_PRICE_CENTS = 39700;
export const THREE_MONTHS_MONTHLY_CENTS = getPlan(LAUNCH_QUARTER.plan)!.priceCents;
export const THREE_MONTHS_CREDIT_CENTS = THREE_MONTHS * THREE_MONTHS_MONTHLY_CENTS;
/** How long after the first payment it can be bought (server-enforced). */
export const THREE_MONTHS_WINDOW_HOURS = 24;
/** Off switch: row with enabled=false. No row = on. */
export const THREE_MONTHS_FLAG = "sys_three_months";
/** CreditLedger note on the 0-credit row that records the purchase. */
export const THREE_MONTHS_NOTE = "three_months_prepaid";
export const THREE_MONTHS_PATH = "/ads/next-3";

const usd = (cents: number) => `$${(cents / 100).toFixed(0)}`;
export const THREE_MONTHS_PRICE = usd(THREE_MONTHS_PRICE_CENTS);
export const THREE_MONTHS_COPY = {
  title: "You're in! Want your next 3 months for less?",
  compare: `Pay ${THREE_MONTHS_PRICE} today instead of ${usd(THREE_MONTHS_CREDIT_CENTS)}. You save ${usd(THREE_MONTHS_CREDIT_CENTS - THREE_MONTHS_PRICE_CENTS)}.`,
  lines: [
    "Your first month is already paid. This pays for the 3 months after it.",
    `After that it's ${usd(THREE_MONTHS_MONTHLY_CENTS)} a month. Cancel anytime online.`,
    "Cancel early and Ozzy still works until the months you paid for are over.",
    `Not happy in your first 30 days? You get this ${THREE_MONTHS_PRICE} back along with your ${usd(offerFirstPaymentCents(LAUNCH_QUARTER))}.`,
  ],
  button: `Yes, add 3 months for ${THREE_MONTHS_PRICE}`,
  no: "No thanks, keep going",
  window: `You can only get this price in the first ${THREE_MONTHS_WINDOW_HOURS} hours after you join.`,
} as const;
/** Above the pay button on Stripe. */
export const THREE_MONTHS_TERMS = `${THREE_MONTHS_PRICE} once, for the 3 months after your first month of Ozzy Ad Department. After those, ${usd(THREE_MONTHS_MONTHLY_CENTS)}/month until you cancel. Cancel early and your plan stays on until the months you paid for are over. If you use the 30-day guarantee on your first payment, this payment is refunded too. You pay for ad spend separately.`;

/** Only our own pages, so the offer can't be turned into a redirect to somewhere else. */
export function nextPath(raw: unknown): string {
  return typeof raw === "string" && /^\/(ads|studio)\/[^\\\s]*$/.test(raw) && !raw.includes("//") ? raw : "/ads/billing?checkout=success";
}

const SESSION = "session_id={CHECKOUT_SESSION_ID}";
/** After the $97: this offer first, then the page the buyer was going to. Same-origin success URLs only. */
export function viaThreeMonths(successUrl: string, base: string): string {
  if (!successUrl.startsWith(`${base}/`)) return successUrl;
  const next = successUrl
    .slice(base.length)
    .replace(SESSION, "")
    .replace(/\?&/, "?")
    .replace(/&&+/g, "&")
    .replace(/[?&]$/, "");
  return `${base}${THREE_MONTHS_PATH}?next=${encodeURIComponent(next)}&${SESSION}`;
}
/** The page the buyer was going to, with the paid $97 session put back so that page confirms the payment as before. */
export function continueHref(next: string, sessionId: string | null): string {
  return sessionId ? `${next}${next.includes("?") ? "&" : "?"}session_id=${encodeURIComponent(sessionId)}` : next;
}

/** `n` monthly renewals after `periodEnd`, on the subscription's own billing day (Jan 31 -> Feb 28 -> Mar 31), as Stripe counts them. UTC seconds. */
export function addBillingMonths(periodEnd: number, n: number, anchor: number): number {
  const end = new Date(periodEnd * 1000), a = new Date(anchor * 1000);
  const month = end.getUTCMonth() + n;
  const last = new Date(Date.UTC(end.getUTCFullYear(), month + 1, 0)).getUTCDate();
  return Math.floor(Date.UTC(end.getUTCFullYear(), month, Math.min(a.getUTCDate(), last), a.getUTCHours(), a.getUTCMinutes(), a.getUTCSeconds()) / 1000);
}
