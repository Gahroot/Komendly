// "Update from my website" (job `brand_refresh`, 1 Dec 2026). Pure TS + zod: engine/Dockerfile COPYs this file, so no Prisma/Next imports.
// Web (routes, buttons) and engine (the job) both build/parse through THESE functions, nothing hand-rolled.
//
// What it is: the engine opens the saved website again, reads it the way a first read does, and refreshes the saved brand info
// (logo, colours, fonts, photos, offer, facts...). It is NOT an ad run: no AdRun is made, no credits are reserved or spent, no ad
// is touched. Fields the owner corrected (BrandProfile.userEdited) are never overwritten.
import { z } from "zod";

export const BRAND_REFRESH_JOB_TYPE = "brand_refresh" as const;

/**
 * Below every paid ad job, above the unpaid bonus work (engine queue: run-less jobs rank with paid work, bonus work is <= -1000;
 * paid run jobs sit at +10 or more). A refresh is a convenience: it must never wait in front of, or delay, work a customer paid for.
 */
export const BRAND_REFRESH_JOB_PRIORITY = -500;
export const BRAND_REFRESH_MAX_ATTEMPTS = 2;
/** A job older than this no longer counts as "being read now" (a lost worker must not block asking again for good). */
export const BRAND_REFRESH_INFLIGHT_WINDOW_MS = 15 * 60 * 1000;
/** Asks allowed per website and per workspace in a day (each one is a real site read plus a few small AI calls on our side). */
export const BRAND_REFRESH_RATE = {
  perBrand: { limit: 3, windowSeconds: 24 * 3600 },
  perWorkspace: { limit: 10, windowSeconds: 24 * 3600 },
} as const;

/** Every part of a brand profile a person can see, in the order a summary reads. Same names as the columns, so they match `userEdited`. */
export const BRAND_REFRESH_FIELDS = ["logoKey", "name", "colors", "fonts", "assets", "audience", "mainOffer", "landingPage", "voice", "pains", "proof", "facts"] as const;
export type BrandRefreshField = (typeof BRAND_REFRESH_FIELDS)[number];
const FieldSchema = z.enum(BRAND_REFRESH_FIELDS);

/** Plain words for each field, lower case, as they read inside a sentence ("Updated: logo, colours"). Same words the profile page uses. */
export const BRAND_REFRESH_FIELD_LABELS: Record<BrandRefreshField, string> = {
  name: "brand name",
  colors: "colours",
  fonts: "fonts",
  logoKey: "logo",
  assets: "photos",
  audience: "audience",
  mainOffer: "offer",
  landingPage: "landing page",
  voice: "voice",
  pains: "pains",
  proof: "proof",
  facts: "facts",
};

const NEW_NOUN: Partial<Record<BrandRefreshField, [string, string]>> = {
  colors: ["colour", "colours"],
  fonts: ["font", "fonts"],
  assets: ["photo", "photos"],
  pains: ["pain", "pains"],
  proof: ["proof item", "proof items"],
  facts: ["fact", "facts"],
};

/** "3 new facts", "1 new colour", or just "logo" when no count applies (text fields, the logo, or nothing was added, only changed). */
export function changeLabel(field: BrandRefreshField, added = 0): string {
  const noun = NEW_NOUN[field];
  return noun && added > 0 ? `${added} new ${added === 1 ? noun[0] : noun[1]}` : BRAND_REFRESH_FIELD_LABELS[field];
}

export const BRAND_REFRESH_ERROR_CODES = ["site_unreachable", "nothing_found", "failed"] as const;
export type BrandRefreshErrorCode = (typeof BRAND_REFRESH_ERROR_CODES)[number];

const AS_YOU_LEFT_IT = "Your profile is as you left it.";
/** Plain-words reason for each code, shown as-is. Every one says nothing was changed. */
export function refreshErrorText(code: BrandRefreshErrorCode, domain?: string): string {
  if (code === "site_unreachable") {
    return `We couldn't open ${domain ? domain : "your website"}. Check that the address works for everyone, then try again. ${AS_YOU_LEFT_IT}`;
  }
  if (code === "nothing_found") return `We opened ${domain ? domain : "your website"} but found too little to read there. ${AS_YOU_LEFT_IT}`;
  return `Something went wrong on our side. ${AS_YOU_LEFT_IT} Try again in a few minutes.`;
}

/** AdJob.payload for type `brand_refresh`. No runId: this is not an ad run. */
export const BrandRefreshPayloadSchema = z.object({
  brandId: z.string().min(1),
  refreshId: z.string().min(1).max(80).regex(/^[A-Za-z0-9_-]+$/, "letters and digits only"),
  requestedBy: z.string().min(1),
});
export type BrandRefreshPayload = z.infer<typeof BrandRefreshPayloadSchema>;
export function buildBrandRefreshPayload(i: { brandId: string; refreshId: string; requestedBy: string }): BrandRefreshPayload {
  return BrandRefreshPayloadSchema.parse(i);
}
export function parseBrandRefreshPayload(raw: unknown): BrandRefreshPayload {
  return BrandRefreshPayloadSchema.parse(raw);
}

const FieldRefSchema = z.object({ field: FieldSchema, label: z.string() });
export type BrandRefreshFieldRef = z.infer<typeof FieldRefSchema>;

/**
 * AdJob.result of a finished `brand_refresh` job (written by the engine, read by the web status route).
 * ok:true: `changed` = what we updated (label may carry a count), `kept` = fields the owner edited where the website now says
 * something different, which we did NOT touch, `unchanged` = nothing was updated, `readAt` = when the site was read (ISO).
 * ok:false: nothing was changed.
 */
export const BrandRefreshResultSchema = z.union([
  z.object({ ok: z.literal(true), refreshId: z.string(), changed: z.array(FieldRefSchema), kept: z.array(FieldRefSchema), unchanged: z.boolean(), readAt: z.string() }),
  z.object({ ok: z.literal(false), refreshId: z.string(), code: z.enum(BRAND_REFRESH_ERROR_CODES), message: z.string() }),
]);
export type BrandRefreshResult = z.infer<typeof BrandRefreshResultSchema>;

/** What the status route returns (and the buttons show). `at` = when the job was asked (pending) or finished (done, failed). */
export type BrandRefreshState = "none" | "pending" | "done" | "failed";
export interface BrandRefreshView {
  state: BrandRefreshState;
  /** When the saved info was last read from the website (ISO), or null when we can't say honestly. */
  lastReadAt: string | null;
  at?: string;
  result?: BrandRefreshResult;
}

export interface BrandRefreshSummary {
  /** "Nothing new on your site." or "Updated: logo, 2 new colours, 3 new facts." */
  headline: string;
  /** "Kept what you edited: offer, audience." or null. */
  kept: string | null;
}

/** The plain summary of a finished read. Deterministic: no model text reaches the customer. */
export function summarizeRefresh(result: Extract<BrandRefreshResult, { ok: true }>): BrandRefreshSummary {
  const headline = result.changed.length === 0 ? "Nothing new on your site." : `Updated: ${result.changed.map((c) => c.label).join(", ")}.`;
  const kept = result.kept.length === 0 ? null : `Kept what you edited: ${result.kept.map((k) => k.label).join(", ")}.`;
  return { headline, kept };
}
