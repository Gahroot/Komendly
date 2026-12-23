// Done for you: Nolan makes and runs the client's ads himself (founder decision 23 Dec 2026: premium, nothing in the middle).
// NOT Growth Autopilot (software, billing-config.ts). Sold by hand: /done-for-you is unlisted (noindex, not linked) and the
// payment links are sent privately after a call. Client-safe, pure. Never promise leads, sales or bookings here.
export const MANAGED_PRODUCT = "managed";
export const MANAGED_MONTHLY_USD = 5000;
export const MANAGED_SETUP_USD = 7500;
export const MANAGED_COMMIT_MONTHS = 3;
export const MANAGED_MIN_SPEND_USD = 2000;
export const MANAGED_RECOMMENDED_SPEND_USD = 3000;
/** New Year's offer (founder yes, 23 Dec 2026). The page hides it by itself after 15 Jan ET; set spots to 0 when both are sold. */
export const NEW_YEAR_ENDS_AT = new Date("2027-01-16T05:00:00Z");
export const NEW_YEAR_SPOTS: number = 2;
export const newYearOpen = (now: Date): boolean => NEW_YEAR_SPOTS > 0 && now < NEW_YEAR_ENDS_AT;
export const MANAGED_REQUEST_EVENT = "managed_request";

export const usd = (n: number): string => `$${n.toLocaleString("en-US")}`;

export const MANAGED_BUDGETS = [
  { value: "2-3k", label: "$2,000 to $3,000 a month" },
  { value: "3-5k", label: "$3,000 to $5,000 a month" },
  { value: "5-10k", label: "$5,000 to $10,000 a month" },
  { value: "10k+", label: "More than $10,000 a month" },
  { value: "unsure", label: "Not sure yet" },
] as const;

/** Stripe objects for this service. Both product webhooks ignore them: no workspace, plan or recovery email is involved. */
export function isManagedStripeObject(obj: unknown): boolean {
  if (!obj || typeof obj !== "object") return false;
  const o = obj as { metadata?: { product?: unknown }; parent?: { subscription_details?: { metadata?: { product?: unknown } } } };
  return o.metadata?.product === MANAGED_PRODUCT || o.parent?.subscription_details?.metadata?.product === MANAGED_PRODUCT;
}
