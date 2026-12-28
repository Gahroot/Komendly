// Shared Stripe Checkout copy so every checkout reads as Komendly + Ozzy (not the Stripe account's legal name).
// custom_text renders above the pay button; max 1200 chars each.
import { ADS_GUARANTEE, AGENCY_USAGE_MULTIPLE, AUTOPILOT_DISPLAY_NAME, AUTOPILOT_FOUNDING_LINE, AUTOPILOT_PLAN_NAME, AUTOPILOT_PRICE_LOCK, PLAN_USAGE_NOTE, PLAN_PRICE_LOCK, PLAN_TERMS } from "@/lib/ads/billing-config";

/** Per-session Checkout branding: shows Komendly + the Ozzy mark instead of the Stripe account's legal name/colours. */
function brandingSettings() {
  const base = (process.env.NEXT_PUBLIC_APP_URL || "https://www.komendly.com").replace(/\/$/, "");
  const logo = { type: "url" as const, url: `${base}/brand/komendly-mark-512.png` };
  return { display_name: "Komendly", logo, icon: logo, button_color: "#ffcf4a", background_color: "#ffffff", border_style: "rounded" as const };
}

/**
 * `terms`: one plain price line for discounted first months (launch offers), shown first, e.g.
 * "$97 today, then $197/month, renews monthly." Build it with launchOfferTerms (src/lib/ads/plan-checkout.ts).
 */
export type CheckoutTextKind = "plan" | "pack" | "testimonials" | "department" | "autopilot" | "agency" | "editor_pass";

/**
 * Which checkout text an ads purchase gets, from the plan it buys (a plan key, or an offer's plan): Growth Autopilot and
 * Agency have their own text; Ozzy Ad Department gets the do-it-yourself text (the word founding means only the 10 Growth Autopilot spots;
 * Agency used to get this text because it also has a usage multiple). One-time packs get the pack text.
 */
export function checkoutTextKind(planKey: string | null | undefined, recurring: boolean, topupKey?: string | null): CheckoutTextKind {
  if (!recurring && topupKey === "editor_pass") return "editor_pass"; // no credits: its own text, never "credits land in your account"
  if (!recurring) return "pack";
  if (planKey === "autopilot") return "autopilot";
  if (planKey === "agency") return "agency";
  if (planKey === "ad_department") return "department";
  return "plan";
}

export function komendlyCheckoutText(kind: CheckoutTextKind = "plan", opts: { terms?: string | null } = {}) {
  const body =
    kind === "agency"
      ? `Ozzy Agency: everything in Ozzy Ad Department for your client brands, ${AGENCY_USAGE_MULTIPLE}x the usage of Starter, 3 AI testimonial videos and 4 gift packs a month. ${ADS_GUARANTEE} Cancel anytime in Billing.`
      : kind === "autopilot"
      ? `${AUTOPILOT_DISPLAY_NAME} (${AUTOPILOT_PLAN_NAME}). ${AUTOPILOT_PRICE_LOCK} ${AUTOPILOT_FOUNDING_LINE} Ad spend is paid by you directly to Meta and never goes over your monthly limit. ${ADS_GUARANTEE}`
      : kind === "department"
      ? `Ozzy Ad Department: fresh ads every week, set up in your own Facebook or Google ad account when you say OK. ${PLAN_USAGE_NOTE} ${PLAN_TERMS} ${PLAN_PRICE_LOCK} ${ADS_GUARANTEE}`
      : kind === "editor_pass"
      ? "Komendly ad editor pass: edit the words, colours, style and photo of any of your ads for 30 days. One payment, no subscription, nothing renews. Your ads stay yours to keep."
      : kind === "pack"
      ? "Komendly: Ozzy makes your ads and videos. Credits land in your account right after payment and never expire."
      : kind === "testimonials"
        ? "Komendly: Ozzy turns your real reviews into video testimonials."
        : `Komendly: Ozzy makes your ads and videos. ${ADS_GUARANTEE} Cancel anytime in Billing.`;
  const line = opts.terms ? `${opts.terms} ${body}` : body;
  return { custom_text: { submit: { message: line.slice(0, 1200) } }, branding_settings: brandingSettings() };
}

function parseOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
  } catch {
    return null;
  }
}

/** Return an allowlisted origin for Stripe success/cancel/portal redirects, never trusting arbitrary Origin headers. */
export function safeCheckoutOrigin(request: { headers: { get(name: string): string | null }; nextUrl: { origin: string } }): string {
  const sent = parseOrigin(request.headers.get("origin"));
  const configured = parseOrigin(process.env.NEXT_PUBLIC_APP_URL);
  if (configured) {
    if (sent === configured) return sent;
    if (sent) {
      try {
        const s = new URL(sent);
        const c = new URL(configured);
        if (s.protocol === c.protocol && s.port === c.port && s.hostname.replace(/^www\./, "") === c.hostname.replace(/^www\./, "")) {
          return sent;
        }
      } catch {
        // fall through to configured origin
      }
    }
    return configured;
  }
  const reqOrigin = parseOrigin(request.nextUrl.origin);
  if (sent && sent === reqOrigin) return sent;
  return reqOrigin ?? "http://localhost:3000";
}
