// What the pack page says when Stripe sends the owner back to it (?checkout=success&bought=<kind>, ?checkout=canceled).
// ?bought=unlock_pack is NOT here: its "Your pack is unlocked" card already exists (unlock-pack-offer.tsx). Pure.
import { EDITOR_PASS, UNLOCK_PACK } from "./billing-config";
import { EDIT_PASS_DAYS } from "./edit-contract";
import { checkoutReturnMessage, type CheckoutReturnState } from "./plan-checkout";

export type PackReturn = { type: "paid"; bought: string; adId: string | null } | { type: "canceled" };

/** One plain line, nothing else: a cancelled checkout changes nothing about the pack. */
export const CANCELED_LINE = "No payment was made. Your ads are still here.";

/** The query keys this page owns on the way back from Stripe: cleared (history.replaceState) once the banner has been read. */
export const RETURN_PARAMS = ["checkout", "bought", "ad", "session_id", "declined"] as const;

export function parsePackReturn(search: string): PackReturn | null {
  const q = new URLSearchParams(search);
  const checkout = q.get("checkout");
  if (checkout === "canceled" || checkout === "cancelled") return { type: "canceled" };
  const bought = q.get("bought");
  if (checkout === "success" && bought && bought !== UNLOCK_PACK.key) return { type: "paid", bought, adId: q.get("ad") };
  return null;
}

/** What the "Set them up with Ozzy" button says to Ozzy for the owner. */
export const RUN_MY_PACK_PROMPT = "I just joined. Help me run the ads from my free pack on Facebook and Instagram. What do we need to set up first?";

export interface PackReturnBanner {
  headline: string;
  detail?: string;
  action?: { label: string; href: string };
}

/** `state` is what the server really found when it checked the payment on this page load; only "paid" says "Payment received". */
export function packReturnBanner(r: Extract<PackReturn, { type: "paid" }>, state: CheckoutReturnState = "paid"): PackReturnBanner {
  if (state !== "paid") return { headline: checkoutReturnMessage(state, false, r.bought) };
  if (r.bought === EDITOR_PASS.key) return { headline: "Payment received", detail: `You can edit your ads for the next ${EDIT_PASS_DAYS} days. Tap Edit under any ad.` };
  if (r.bought === "ad_department") return { headline: "You're in. Let's get these ads running.", detail: "Next, Ozzy helps you connect your Facebook ad account and sets these ads up in it. They stay paused until you turn them on.", action: { label: "Set them up with Ozzy", href: `/studio?prompt=${encodeURIComponent(RUN_MY_PACK_PROMPT)}` } };
  return { headline: "Payment received", detail: "Thank you. It's on your account now.", action: { label: "Make more ads", href: "/ads/app" } };
}
