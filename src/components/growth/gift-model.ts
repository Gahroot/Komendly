// Pure rules and words for the gift pages (no React). The limits and checks here are the same ones the server enforces in
// src/lib/ads/gifts.ts (CreateGiftSchema, decideGiftQuota); nothing here loosens them.
import { isValidSiteUrl } from "@/lib/ads/url-submit";
import type { GiftQuota, GiftView } from "@/lib/ads/gift-client";

export const GIFT_EXPLAIN = "Send 3 free ads to a business you know.";
export const GIFT_EXPLAIN_MORE = "Ozzy makes the ads from their website. They get a page with the ads and your name on it.";
export const GIFT_LIMITS = { sender: 40, recipient: 60, note: 280 } as const;
export const GIFT_FORM_ERRORS = {
  url: "Paste their website, e.g. joesbakery.com",
  sender: "Add your first name so they know who it's from.",
} as const;
export const GIFT_UNVERIFIED = "Confirm your email first, then you can send a gift pack.";

export interface GiftFormValues {
  url: string;
  senderName: string;
  recipientName: string;
  note: string;
}
export type GiftFormErrors = { url?: string; sender?: string };

/** Same checks as before, now one message per field: a valid website, and your first name. */
export function validateGiftForm(v: Pick<GiftFormValues, "url" | "senderName">): GiftFormErrors {
  const errors: GiftFormErrors = {};
  if (!isValidSiteUrl(v.url)) errors.url = GIFT_FORM_ERRORS.url;
  if (!v.senderName.trim()) errors.sender = GIFT_FORM_ERRORS.sender;
  return errors;
}

export type GiftTone = "working" | "ready" | "opened" | "failed";
export interface GiftStatusWords {
  label: "Making ads" | "Ads ready" | "Opened" | "Couldn't finish";
  tone: GiftTone;
}

/** The status in words a person knows: making, ready, opened (a real person looked at the page), or couldn't finish. */
export function giftStatusWords(g: Pick<GiftView, "status" | "viewCount">): GiftStatusWords {
  if (g.status === "failed") return { label: "Couldn't finish", tone: "failed" };
  if (g.status !== "ready") return { label: "Making ads", tone: "working" };
  return g.viewCount > 0 ? { label: "Opened", tone: "opened" } : { label: "Ads ready", tone: "ready" };
}

/** "Not opened yet" / "Opened 1 time" / "Opened 3 times". */
export function opensText(viewCount: number): string {
  return viewCount <= 0 ? "Not opened yet" : `Opened ${viewCount} ${viewCount === 1 ? "time" : "times"}`;
}

/** The small badge next to the Send button: how many gifts this person has left. Same sources as decideGiftQuota. */
export function quotaBadge(q: Extract<GiftQuota, { ok: true }>): string {
  switch (q.source) {
    case "admin_outreach": return "Admin outreach";
    case "partner_demo": return `Partner demo: ${q.remaining ?? 0} more this month`;
    case "paid_monthly": return `${(q.remaining ?? 0) + 1} left this month`;
    default: return "1 free gift";
  }
}

/** Under the button: what sending will use up. null when it uses nothing to explain (admin outreach). */
export function quotaHint(q: Extract<GiftQuota, { ok: true }>): string | null {
  switch (q.source) {
    case "admin_outreach": return null;
    case "partner_demo": return "This uses one of your partner demo gifts.";
    case "paid_monthly": return "This uses one of your gifts for this month.";
    default: return "This uses your free gift.";
  }
}

/** What the receiver's page says at the top (same words as /gift/<token>): "<You> made you these". */
export function previewHeading(senderName: string): string {
  return `${senderName.trim() || "You"} made you these`;
}
export function previewBadge(recipientName: string, domain: string): string {
  return `A gift for ${recipientName.trim() || domain || "your business"}`;
}

/** "https://www.joesbakery.com/menu" or "joesbakery.com" -> "joesbakery.com"; "" when it isn't a website yet (for the preview only). */
export function siteDomain(input: string): string {
  const t = input.trim();
  if (!isValidSiteUrl(t)) return "";
  try {
    return new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Server answers that are about the website field (not the whole form). */
export const GIFT_URL_ERROR_CODES: ReadonlySet<string> = new Set(["blocked_url", "own_domain"]);
