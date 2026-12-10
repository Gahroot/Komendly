// Cancel-save offer: before a paying subscriber goes to Stripe's portal to cancel, offer a smaller plan instead
// (Hormozi $100M Money Models: the DOWNSELL / "menu" at the moment of churn keeps the customer and the account).
// Pure + client-safe. Stripe PAUSE is not offered: the repo has no Stripe pause_collection support anywhere (webhook,
// portal config, team stop), and a half-built pause would leave Ozzy's access rules undefined. Downgrade only.
// Server: src/app/api/ads-billing/downgrade/route.ts (price swap, replay-guarded); the webhook's onSubscriptionChanged
// already maps the new price to adsPlan, so a Customer-Portal switch and this one behave the same.
import { getPlan, type AdsPlanKey } from "./billing-config";

/** Plans that get the offer (monthly only). Autopilot is excluded: switching it would have to stop Ozzy's team first. */
export const CANCEL_SAVE_FROM: readonly AdsPlanKey[] = ["ad_department", "agency"];
export const CANCEL_SAVE_TARGET: AdsPlanKey = "starter";
export const CANCEL_SAVE_EVENT = "cancel_save_downgraded";

export interface CancelSaveOffer { from: AdsPlanKey; to: AdsPlanKey; toName: string; toPriceCents: number }

/** The offer a live, monthly, non-Shopify subscriber on a bigger plan sees; null = no offer (just the portal). */
export function cancelSaveOffer(ws: { adsPlan: string; subscriptionStatus: string; stripeSubscriptionId: string | null }, interval: "month" | "year" | null): CancelSaveOffer | null {
  if (!ws.stripeSubscriptionId || !["active", "past_due"].includes(ws.subscriptionStatus)) return null;
  if (interval !== "month" || !(CANCEL_SAVE_FROM as readonly string[]).includes(ws.adsPlan)) return null;
  const to = getPlan(CANCEL_SAVE_TARGET);
  return to ? { from: ws.adsPlan as AdsPlanKey, to: to.key, toName: to.name, toPriceCents: to.priceCents } : null;
}

/** What the dialog says you keep and lose (only facts of the plans in billing-config). */
export const CANCEL_SAVE_KEEPS = "Your account, brands and every ad you made stay. Credits already in your account this month stay until your next renewal.";
export const CANCEL_SAVE_LOSES = "The weekly drop, Ozzy Ad Coach and the bonuses end, and your monthly usage drops to Starter's.";
