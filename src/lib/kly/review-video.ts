// review_quote_video contract (web, engine, kly): a $0 animated review-quote video rendered locally by the engine
// (sharp + ffmpeg, no paid provider). Two producers: Kly review_gifts (giftId = KlyReviewGift id) and the free web tool
// /tools/review-video-ad (toolToken set; no KlyReviewGift row, result keys in AdJob.result). Pure TS + zod only.
import { z } from "zod";

export const REVIEW_QUOTE_JOB_TYPE = "review_quote_video";

export const ReviewQuotePayloadSchema = z.object({
  /** Kly: KlyReviewGift id. Tool: a random id that names the S3 objects. */
  giftId: z.string().min(1),
  businessName: z.string().min(1).max(120),
  domain: z.string().min(1).max(253),
  reviewerName: z.string().min(1).max(60),
  /** Verbatim review words (never rewritten). */
  quote: z.string().min(1).max(600),
  rating: z.number().int().min(1).max(5).nullable(),
  /** Brand colour from the business's site (theme-color), hex. */
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable(),
  /** Free web tool job: secret the visitor's page polls with. Engine renders a clean MP4 + a marked low-res preview. */
  toolToken: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/).optional(),
  /** Tool: the review was pasted by the owner (not read from their site): the end card must not say "published on". */
  pasted: z.boolean().optional(),
});
export type ReviewQuotePayload = z.infer<typeof ReviewQuotePayloadSchema>;

/** S3 key of a rendered review-quote video (Kly gift). */
export const reviewQuoteKey = (giftId: string) => `kly/review-gifts/${giftId}.mp4`;

/** Tool: S3 keys of the clean MP4 (download after sign-up) and the low-res preview with the komendly.com corner mark. */
export const reviewToolKeys = (giftId: string) => ({ clean: `tools/review-video/${giftId}.mp4`, preview: `tools/review-video/${giftId}-preview.mp4` });

/** Corner mark drawn on tool previews. */
export const REVIEW_TOOL_MARK = "komendly.com";

/** AdJob.result of a tool render. */
export const ReviewToolResultSchema = z.object({ key: z.string().min(1), previewKey: z.string().min(1) });
export type ReviewToolResult = z.infer<typeof ReviewToolResultSchema>;

/** The one way to build a tool job's payload (web enqueue). */
export function buildReviewToolPayload(input: { id: string; token: string; businessName: string; domain: string; reviewerName: string; quote: string; rating: number | null; brandColor: string | null; pasted: boolean }): ReviewQuotePayload {
  return ReviewQuotePayloadSchema.parse({
    giftId: input.id,
    businessName: input.businessName.trim().slice(0, 120),
    domain: input.domain.slice(0, 253),
    reviewerName: input.reviewerName.trim().slice(0, 60),
    quote: input.quote.trim().slice(0, 600),
    rating: input.rating && input.rating >= 1 && input.rating <= 5 ? input.rating : null,
    brandColor: input.brandColor && /^#[0-9a-fA-F]{6}$/.test(input.brandColor) ? input.brandColor : null,
    toolToken: input.token,
    pasted: input.pasted,
  });
}

/** The one way to read a tool job's payload back (null when it isn't a tool job). */
export function parseReviewToolPayload(json: unknown): (ReviewQuotePayload & { toolToken: string }) | null {
  const p = ReviewQuotePayloadSchema.safeParse(json);
  return p.success && p.data.toolToken ? (p.data as ReviewQuotePayload & { toolToken: string }) : null;
}
