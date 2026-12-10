// Emails to people who bought the $9 "Unlock this pack": unlock_thanks (~10 min after paying), then unlock_day3 and
// unlock_day7 if they did not take the Growth Autopilot first month. Plain text from Nolan, fixed copy (never the
// AI copywriter); the engine passes click-tracked links. A first-month price is shown only with its real deadline
// (offers.ts, the server's window incl. offer_extended); otherwise the real monthly price. Pure + no package imports (the engine imports it). Rules: no promised leads, sales
// or results; no fake proof; the guarantee is about OUR work (AUTOPILOT_GUARANTEE_LINE).
// Growth Autopilot paused for new buyers (1 Dec 2026, AUTOPILOT_SELLING false): every email pitches Ozzy Ad Department
// (do it yourself, the owner posts the ads) and never mentions done for you. Flip the switch and the old copy returns.
import { AUTOPILOT_FIRST_MONTH_LINE, AUTOPILOT_GUARANTEE_LINE, AUTOPILOT_SELLING, DIY_PRICE_LINE, DIY_STEP_DOWN, HERO_INCLUDES, PUBLIC_OFFER } from "../public-offer";
import { ADS_GUARANTEE } from "../billing-config";
import { deadlineWords } from "./offers";

export const UNLOCK_KINDS = ["unlock_thanks", "unlock_day3", "unlock_day7"] as const;
export type UnlockKind = (typeof UNLOCK_KINDS)[number];
export function isUnlockKind(kind: string): kind is UnlockKind {
  return (UNLOCK_KINDS as readonly string[]).includes(kind);
}

/** Replies go to Nolan's own inbox. */
export const UNLOCK_REPLY_TO = "nolan@prestyj.com";

export interface UnlockEmailInput {
  kind: UnlockKind;
  firstName: string | null;
  brandName: string | null;
  /** Plain link to the unlocked pack (where every ad downloads). */
  packUrl: string;
  /** Same page with the one-time offer card open. */
  offerUrl: string;
  /** Plain link to the plans page. */
  pricingUrl: string;
  unsubscribeUrl: string;
  /** The $97 first month can still be bought (7-day window open, spot free). False = don't mention that price. */
  autopilotOpen: boolean;
  /** The Ad Department first-month price ($97) is still open; false = state only the monthly price. */
  diyFirstMonthOpen: boolean;
  /** Real close time of the open Growth Autopilot first month (shown on day 3 / day 7). */
  autopilotExpiresAt?: Date | null;
  /** Real close time of the open Ad Department first month (shown on day 7). */
  diyExpiresAt?: Date | null;
}

const until = (d: Date | null | undefined) => (d ? ` until ${deadlineWords(d)}` : "");

export interface UnlockEmail {
  subject: string;
  text: string;
}

/** "Done for you" + what's included. A plain list ("a, b, and c") becomes one "- item" line each, so it never reads as one long sentence; text already in sentences stays a paragraph. */
function doneForYou(list: string): string[] {
  const items = /\.\s/.test(list) ? [] : list.split(/,\s+(?:and\s+)?|;\s+/).map((x) => x.trim()).filter(Boolean);
  return items.length > 1 ? ["Done for you:", ...items.map((x) => `- ${x}`)] : [`Done for you: ${list.replace(/\.?$/, ".")}`];
}

/** "a, b; c" -> "a, b. C." (each clause after a semicolon becomes its own short sentence). */
function sentences(text: string): string {
  return text.split(/;\s+/).map((x, n) => (n ? x.charAt(0).toUpperCase() + x.slice(1) : x)).map((x) => (/[.!?]$/.test(x) ? x : `${x}.`)).join(" ");
}

/** Ozzy Ad Department, the plan every unlock email points to while Growth Autopilot is paused. Real monthly price unless the first month is open. */
function adDepartmentPitch(i: UnlockEmailInput): string[] {
  return [
    `Want fresh ads like these every week? ${PUBLIC_OFFER.diyName} makes new ads from your website every week, plus a short video. Ozzy Ad Coach tells you what's working. You post the ads yourself.`,
    "",
    "Bonuses: a website check-up, a 30-day ad plan and a hook & caption library.",
    "",
    i.diyFirstMonthOpen
      ? `${DIY_PRICE_LINE}. The first-month price is open${until(i.diyExpiresAt)}. Your price stays the same while you stay subscribed.`
      : `${PUBLIC_OFFER.diyName} is ${PUBLIC_OFFER.diyPrice}/month. Your price stays the same while you stay subscribed.`,
    `Cancel anytime online. ${ADS_GUARANTEE}`,
    "",
    `See it here: ${i.pricingUrl}`,
  ];
}

export function unlockEmail(i: UnlockEmailInput): UnlockEmail {
  if (!AUTOPILOT_SELLING) return pausedUnlockEmail(i);
  const hi = `Hi ${i.firstName?.trim() || "there"},`;
  const brand = i.brandName?.trim() || null;
  const sign = ["", "Nolan", "", "--", `Don't want these emails? Unsubscribe: ${i.unsubscribeUrl}`];
  const ask = `What do you hope these ads do for ${brand ?? "you"}? Hit reply. I read every one myself.`;
  const upsell = i.autopilotOpen
    ? [
        "Rather not do it yourself? We can put them live in your own Facebook and Instagram account for you.",
        "",
        `Growth Autopilot is ${AUTOPILOT_FIRST_MONTH_LINE}.${i.kind !== "unlock_thanks" && i.autopilotExpiresAt ? ` The first-month price is open${until(i.autopilotExpiresAt)}.` : ""}`,
        ...doneForYou(HERO_INCLUDES),
        "",
        "You pay your ad spend straight to Meta.",
        "",
        AUTOPILOT_GUARANTEE_LINE,
        "",
        `Details, no pressure: ${i.offerUrl}`,
      ]
    : [
        `Rather not do it yourself? Growth Autopilot puts your ads live in your own Facebook and Instagram account for you${i.kind === "unlock_thanks" ? "" : `, ${PUBLIC_OFFER.heroPrice}/month`}. Reply and I'll tell you how it works. No pressure.`,
      ];
  if (i.kind === "unlock_thanks") {
    return {
      subject: brand ? `you unlocked your ${brand} ads` : "you unlocked your komendly ads",
      text: [
        hi,
        "",
        "Thank you for unlocking your pack. It means a lot.",
        "",
        `To get all your ads, open your pack and press "Download all": ${i.packUrl}`,
        "",
        ...upsell,
        "",
        ask,
        ...sign,
      ].join("\n"),
    };
  }
  if (i.kind === "unlock_day3") {
    return {
      subject: brand ? `${brand}: did the ads go live?` : "did your ads go live?",
      text: [
        hi,
        "",
        `Quick check-in: are your ${brand ? `${brand} ` : ""}ads live yet? Posting them takes a few minutes. The in-app guide walks you through it: ${i.packUrl}`,
        "",
        ...upsell,
        "",
        ask,
        ...sign,
      ].join("\n"),
    };
  }
  // unlock_day7: the step-down. Different terms (you post, we make), not a cheaper Autopilot.
  return {
    subject: brand ? `${brand}: a lighter way to keep the ads coming` : "a lighter way to keep the ads coming",
    text: [
      hi,
      "",
      "Prefer to post the ads yourself? There's a lighter plan where you stay in control.",
      "",
      `${i.diyFirstMonthOpen ? `${DIY_STEP_DOWN.priceLine}. The first-month price is open${until(i.diyExpiresAt)}` : `${DIY_STEP_DOWN.name}: ${DIY_STEP_DOWN.monthly}/month`}. Cancel anytime online.`,
      "",
      ...(i.autopilotOpen ? [`Rather we run them for you? Growth Autopilot is ${AUTOPILOT_FIRST_MONTH_LINE}${i.autopilotExpiresAt ? `, first-month price open${until(i.autopilotExpiresAt)}` : ""}: ${i.offerUrl}`, ""] : []),
      `What you get: ${sentences(DIY_STEP_DOWN.terms)}`,
      "",
      `See it here: ${i.pricingUrl}`,
      "",
      ask,
      ...sign,
    ].join("\n"),
  };
}

/** While Growth Autopilot is paused: the same three emails, pitching only Ozzy Ad Department. */
function pausedUnlockEmail(i: UnlockEmailInput): UnlockEmail {
  const hi = `Hi ${i.firstName?.trim() || "there"},`;
  const brand = i.brandName?.trim() || null;
  const sign = ["", "Nolan", "", "--", `Don't want these emails? Unsubscribe: ${i.unsubscribeUrl}`];
  const ask = `What do you hope these ads do for ${brand ?? "you"}? Hit reply. I read every one myself.`;
  const opener =
    i.kind === "unlock_thanks"
      ? ["Thank you for unlocking your pack. It means a lot.", "", `To get all your ads, open your pack and press "Download all": ${i.packUrl}`]
      : i.kind === "unlock_day3"
        ? [`Quick check-in: are your ${brand ? `${brand} ` : ""}ads live yet? Posting them takes a few minutes. The in-app guide walks you through it: ${i.packUrl}`]
        : ["One pack is a good start. If you'd like new ads every week without making them yourself, here's the plan for that."];
  const subject =
    i.kind === "unlock_thanks"
      ? brand ? `you unlocked your ${brand} ads` : "you unlocked your komendly ads"
      : i.kind === "unlock_day3"
        ? brand ? `${brand}: did the ads go live?` : "did your ads go live?"
        : brand ? `${brand}: keep the ads coming` : "keep the ads coming";
  return { subject, text: [hi, "", ...opener, "", ...adDepartmentPitch(i), "", ask, ...sign].join("\n") };
}
