// "Make this ad editable" contract (1 Dec 2026). Pure TS + zod: engine/Dockerfile COPYs this file, so no Prisma/Next/Node imports.
// Web (route, status route, card) and engine (job `convert_flat`) both build/parse through THESE functions.
//
// What it does: an AI-drawn FLAT ad (render.path "composed": the words are baked into the pixels) is turned into an
// editable one: the engine erases the words (one image edit, checked by vision), keeps that clean picture as the
// background and puts the same words back as live text (plate_overlay), so the normal Edit panel works on it.
// The original pictures are kept in the ad's edit history, so Undo brings the flat ad back.
// Cost is ours (subscription image quota); the customer is charged no credits.
import { z } from "zod";

export const CONVERT_JOB_TYPE = "convert_flat" as const;

/** AdsFeatureFlag key. Default OFF: nothing is exposed (route says "not available") until it is switched on. */
export const MAKE_EDITABLE_FLAG = "make_editable" as const;

/** Conversions per workspace per rolling 24 h (each one costs an image edit). Web checks it before queueing, the job re-checks. */
export const CONVERT_DAILY_LIMIT_PER_WORKSPACE = 10;
/** A workspace editing on the one-time editor pass (no plan) gets this many conversions over the pass period (about $2 of image cost at worst). Plans keep the daily cap only. */
export const CONVERT_PASS_LIMIT = 20;
/** Length of that period: the same 30 days as the pass itself (EDIT_PASS_DAYS). */
export const CONVERT_PASS_PERIOD_DAYS = 30;
/** The customer is watching a spinner: same lane as an edit (above paid renders). */
export const CONVERT_JOB_PRIORITY = 150;
/** A conversion older than this no longer blocks the next one (a lost worker must not lock an ad for good). */
export const CONVERT_INFLIGHT_WINDOW_MS = 15 * 60 * 1000;

export const CONVERT_ERROR_CODES = ["not_flat", "not_ready", "erase_failed", "text_left", "busy", "daily_limit", "pass_limit", "render_failed"] as const;
export type ConvertErrorCode = (typeof CONVERT_ERROR_CODES)[number];

/** Plain-words message for each code (shown to the customer as-is). Every "failed" one says nothing was changed. */
export const CONVERT_ERROR_TEXT: Record<ConvertErrorCode, string> = {
  not_flat: "This ad is already editable, so there's nothing to change.",
  not_ready: "This ad isn't ready yet. Try again when it has finished.",
  erase_failed: "We couldn't clean this one up. Nothing was changed.",
  text_left: "We couldn't clear all the words off this picture, so we left the ad as it was. Nothing was changed.",
  busy: "This ad is being changed right now. Wait for it to finish, then try again.",
  daily_limit: "You've reached today's limit for making ads editable. Try again tomorrow.",
  pass_limit: `You've made ${CONVERT_PASS_LIMIT} ads editable with this editor pass, which is all it includes. Ads you've already made editable stay editable.`,
  render_failed: "We couldn't put the words back as text this time. Nothing was changed. Try again in a minute.",
};

/** AdJob.payload for type `convert_flat`. `convertId` makes a retry of the same job harmless (it never edits the picture twice). */
export const ConvertJobPayloadSchema = z.object({
  adId: z.string().min(1),
  convertId: z.string().min(1).max(80).regex(/^[A-Za-z0-9_-]+$/, "letters and digits only"),
  requestedBy: z.string().min(1),
});
export type ConvertJobPayload = z.infer<typeof ConvertJobPayloadSchema>;

export function buildConvertJobPayload(i: { adId: string; convertId: string; requestedBy: string }): ConvertJobPayload {
  return ConvertJobPayloadSchema.parse(i);
}
export function parseConvertJobPayload(raw: unknown): ConvertJobPayload {
  return ConvertJobPayloadSchema.parse(raw);
}

/** AdJob.result of a finished `convert_flat` job (written by the engine, read by the web status route). */
export const ConvertJobResultSchema = z.union([
  z.object({ ok: z.literal(true), convertId: z.string().optional(), version: z.number().int() }),
  z.object({ ok: z.literal(false), convertId: z.string().optional(), code: z.enum(CONVERT_ERROR_CODES), message: z.string() }),
]);
export type ConvertJobResult = z.infer<typeof ConvertJobResultSchema>;

export function convertOk(version: number, convertId?: string): ConvertJobResult {
  return { ok: true, ...(convertId ? { convertId } : {}), version };
}
export function convertFail(code: ConvertErrorCode, convertId?: string): ConvertJobResult {
  return { ok: false, ...(convertId ? { convertId } : {}), code, message: CONVERT_ERROR_TEXT[code] };
}

/**
 * Is this ad a FLAT picture that "Make it editable" can convert? A still ad with a stored layout spec whose image the AI drew
 * whole (render.path "composed"). Template ads are already editable; motion ads, bonus stories and ads without a spec are not.
 */
export function isFlatAd(ad: { kind: string; visualBrief: unknown }): boolean {
  if (ad.kind !== "static") return false;
  const vb = (ad.visualBrief ?? {}) as { render?: { path?: unknown }; spec?: unknown; bonusOf?: unknown; bonusKind?: unknown; locked?: unknown };
  if (!vb.spec || typeof vb.spec !== "object") return false;
  if (vb.bonusOf || vb.bonusKind || vb.locked === true) return false;
  return vb.render?.path === "composed";
}

/** Has this conversion already landed on the ad (history entry or the `converted` marker carries its id)? Makes a retry a no-op. */
export function convertAlreadyDone(visualBrief: unknown, convertId: string): boolean {
  const vb = (visualBrief ?? {}) as { converted?: { convertId?: unknown }; edits?: unknown };
  if (vb.converted && vb.converted.convertId === convertId) return true;
  return Array.isArray(vb.edits) && vb.edits.some((e) => e && typeof e === "object" && (e as { id?: unknown }).id === convertId);
}

export type ConvertJobState = "queued" | "running" | "done" | "failed";
/** What the status route returns. */
export interface ConvertJobStatusView {
  state: ConvertJobState;
  result?: ConvertJobResult;
  /** Plain-words reason, set when state is "failed". */
  error?: string;
}

/**
 * Where the job stands, in plain words. A written result wins over the queue status; a failed row that the engine will
 * retry still reads as running; a job that died without a result reads as a generic "nothing was changed".
 */
export function mapConvertJob(job: { status: string; attempts: number; maxAttempts: number; result: unknown }): ConvertJobStatusView {
  const parsed = ConvertJobResultSchema.safeParse(job.result);
  if (parsed.success) {
    const r = parsed.data;
    return r.ok ? { state: "done", result: r } : { state: "failed", result: r, error: CONVERT_ERROR_TEXT[r.code] };
  }
  if (job.status === "succeeded") return { state: "done" };
  if (job.status === "queued") return { state: "queued" };
  if (job.status === "running") return { state: "running" };
  if (job.status === "failed" && job.attempts < job.maxAttempts) return { state: "running" };
  return { state: "failed", error: CONVERT_ERROR_TEXT.erase_failed };
}
