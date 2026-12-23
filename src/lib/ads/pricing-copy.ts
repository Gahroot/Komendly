// Plain-words copy for the pricing and billing pages: what the plan gives the owner, in sentences, never in credit counts
// or multiples ("20x Starter", "stacked value" and bonus-credit lines are gone on purpose). Every line is backed by
// billing-config (AD_DEPARTMENT_STACK: weekly ads, coach, editing, and the three bonuses) or by the product itself (the chat's
// weekly focus, Ozzy Studio; paid-plan Meta publishing creates everything paused: src/lib/ads/meta/access.ts, core/mapping.ts). Pure.
import { AD_DEPARTMENT_DISPLAY_NAME, AD_DEPARTMENT_STACK, type AdsPlanTier } from "./billing-config";
import { TESTIMONIALS_PER_MONTH } from "../hub/money-model";

/** What Ozzy Ad Department gives the owner, one plain line each. */
export const DEPT_GETS: readonly string[] = [
  "Fresh ads and a short video made from your website every Monday",
  "Tell Ozzy what to push and the weekly ads follow it. Chat with him for video ads from your words",
  "Say OK and Ozzy sets your ads up in your own Facebook or Google ad account, paused until you turn them on",
  "Send Ozzy Ad Coach your results and he tells you which ads to keep and which to stop",
  "Change any ad: the words, colors, style and photo",
  "A website check-up, a 30-day ad plan and a caption library for your business",
  "Make your own extra ads and Studio videos too, with plenty of room each month",
  "No watermark on your ads",
];

/** Secure-payment strip under every pay button. */
export const SECURE_PAYMENT_LINE = "Secure payment by Stripe. We never store your card.";

/** The labels DEPT_GETS covers (weekly ads, editing, coach, check-up, 30-day plan, hook & caption library): a test checks nothing is invented. */
export const DEPT_STACK_LABELS: readonly string[] = AD_DEPARTMENT_STACK.map((i) => i.label);

/** One plain line for a plan in a compact "other plans" list: what the owner gets, with no credit counts or multiples. */
export function planOneLine(p: Pick<AdsPlanTier, "key" | "monthlyCredits" | "highlights">): string {
  if (p.key === "starter") return `About ${p.monthlyCredits} ads or ${p.monthlyCredits / 5} Studio videos a month, all sizes. Edit any ad.`;
  if (p.key === "autopilot") return "Done for you: Ozzy launches and runs your Facebook and Instagram lead ads inside your monthly limit, pauses what wastes money, and emails you every lead.";
  if (p.key === "agency") return `For marketers with client brands: much more room than ${AD_DEPARTMENT_DISPLAY_NAME}, plus ${TESTIMONIALS_PER_MONTH.agency} testimonial videos a month. You approve and post; it does not run ads for you.`;
  return p.highlights[0] ?? "";
}
