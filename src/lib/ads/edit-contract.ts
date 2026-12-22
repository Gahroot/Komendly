// Ad editing contract (v1, 1 Dec 2026). Pure TS + zod: engine/Dockerfile COPYs this file, so no Prisma/Next imports.
// Web (routes, UI, chat) and engine (job `edit_static`) both build/parse through THESE functions, nothing hand-rolled.
//
// What an edit is: a small patch on the ad's stored layout spec (Ad.visualBrief.spec = AdSpec), re-rendered by the
// existing HTML template renderer. No image model is called, so a text/colour/layout/photo edit costs $0 and the text
// is exactly what the customer typed. Ads made by the AI image path ("composed": text baked into the pixels) cannot be
// edited this way; they get "redo" (new image from the customer's note, costs credits) until the plate pipeline lands.
import { z } from "zod";

export const EDIT_JOB_TYPE = "edit_static" as const;

/** CreditLedger note on the one-time "Ad editor pass" topup row (entitlement = a row with this note in the last EDIT_PASS_DAYS). */
export const EDIT_PASS_NOTE = "editor_pass";
export const EDIT_PASS_DAYS = 30;

/** Max edits kept per ad (oldest dropped; each keeps what undo needs). */
export const MAX_EDIT_HISTORY = 20;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "use a 6-digit hex colour like #1A73E8");

/**
 * One customer edit. Every field optional; at least one required. `null` clears (body/cta/imageKey).
 * The engine rejects what the chosen layout can't do, with an EditErrorCode, and changes nothing.
 */
export const AdEditPatchSchema = z
  .object({
    headline: z.string().trim().min(1).max(90).optional(),
    body: z.string().trim().max(220).nullable().optional(),
    cta: z.string().trim().max(30).nullable().optional(),
    /** A template id the renderer knows (engine/src/render/static/layout.ts TEMPLATE_IDS). */
    layout: z.string().trim().min(1).max(40).optional(),
    /** A brand asset key, or an uploaded image key (`ws/<workspaceId>/uploads/<id>.<ext>`); null = no photo (text layout). */
    imageKey: z.string().trim().min(1).max(300).nullable().optional(),
    /** Main accent colour override for this ad only. */
    accent: hex.optional(),
    /** Background family: accent colour, dark, or light page. */
    theme: z.enum(["accent", "dark", "page"]).optional(),
    /** Show or hide the brand logo on this ad. */
    logo: z.enum(["show", "hide"]).optional(),
  })
  .strict()
  .refine((p) => Object.keys(p).length > 0, "empty edit");
export type AdEditPatch = z.infer<typeof AdEditPatchSchema>;

export const EDIT_ERROR_CODES = ["not_editable", "text_too_long", "layout_unsupported", "image_missing", "image_unusable", "unsupported_field", "render_failed", "stale"] as const;
export type EditErrorCode = (typeof EDIT_ERROR_CODES)[number];
/** Plain-words message for each error code (shown to the customer as-is). */
export const EDIT_ERROR_TEXT: Record<EditErrorCode, string> = {
  not_editable: "The words on this ad are part of the picture, so they can't be changed. Make new ads from your pack page to get something different.",
  text_too_long: "That text is too long for this layout. Shorten it, or pick a different layout.",
  layout_unsupported: "This layout can't do that change. Try a different layout.",
  image_missing: "That image is no longer available. Pick or upload another one.",
  image_unusable: "That image can't be used (too small or not a picture). Try a larger JPG or PNG.",
  unsupported_field: "That change isn't available for this ad.",
  render_failed: "We couldn't render that change. Nothing was changed. Try again in a minute.",
  stale: "This ad changed while you were editing. Reload and try again.",
};

/** AdJob.payload for type `edit_static`. Either apply a patch or undo one earlier edit (the newest one). */
export const EditJobPayloadSchema = z.union([
  z.object({ adId: z.string().min(1), editId: z.string().min(1), patch: AdEditPatchSchema, requestedBy: z.string().min(1), baseEditId: z.string().nullable().optional() }),
  z.object({ adId: z.string().min(1), editId: z.string().min(1), undo: z.literal(true), requestedBy: z.string().min(1) }),
]);
export type EditJobPayload = z.infer<typeof EditJobPayloadSchema>;

export function buildEditJobPayload(i: { adId: string; editId: string; requestedBy: string; patch: AdEditPatch; baseEditId?: string | null } | { adId: string; editId: string; requestedBy: string; undo: true }): EditJobPayload {
  return EditJobPayloadSchema.parse(i);
}
export function parseEditJobPayload(raw: unknown): EditJobPayload {
  return EditJobPayloadSchema.parse(raw);
}

/** AdJob.result for a finished `edit_static` job (written by the engine, read by the web status route). */
export const EditJobResultSchema = z.union([
  z.object({ ok: z.literal(true), editId: z.string(), version: z.number().int(), ratios: z.array(z.string()) }),
  z.object({ ok: z.literal(false), editId: z.string(), code: z.enum(EDIT_ERROR_CODES), message: z.string() }),
]);
export type EditJobResult = z.infer<typeof EditJobResultSchema>;

/** Edits per workspace per hour (an edit is a free re-render, so this only stops a runaway client or script). */
export const EDIT_RATE = { limit: 30, windowSeconds: 3600 } as const;
/** Above paid renders (100 + 50) and restores (120): the customer is watching a spinner. */
export const EDIT_JOB_PRIORITY = 150;
/** A job older than this no longer blocks the next edit (a lost worker must not lock an ad for good). */
export const EDIT_INFLIGHT_WINDOW_MS = 10 * 60 * 1000;

/**
 * Where an edit job stands, in the customer's words. A written result wins over the queue status (the engine may record a
 * plain failure on a finished or a failed row); a failed row that will be retried still reads as running.
 */
export function mapEditJob(job: { status: string; attempts: number; maxAttempts: number; result: unknown }): { state: "queued" | "running" | "done" | "failed"; result?: EditJobResult; error?: string } {
  const parsed = EditJobResultSchema.safeParse(job.result);
  if (parsed.success) {
    const r = parsed.data;
    return r.ok ? { state: "done", result: r } : { state: "failed", result: r, error: EDIT_ERROR_TEXT[r.code] };
  }
  if (job.status === "succeeded") return { state: "done" };
  if (job.status === "queued") return { state: "queued" };
  if (job.status === "running") return { state: "running" };
  if (job.status === "failed" && job.attempts < job.maxAttempts) return { state: "running" }; // waiting for an engine retry
  return { state: "failed", error: EDIT_ERROR_TEXT.render_failed };
}

/** One entry of Ad.visualBrief.edits (newest last, max MAX_EDIT_HISTORY). `before` is what undo restores. */
export const EditHistoryEntrySchema = z.object({
  id: z.string(),
  at: z.string(), // ISO time
  by: z.string(), // user id
  patch: AdEditPatchSchema,
  before: z.object({
    spec: z.record(z.string(), z.unknown()), // the AdSpec before this edit
    overrides: z.record(z.string(), z.unknown()).nullable().optional(), // visualBrief.overrides before (accent/theme/logo)
    assets: z.array(z.object({ ratio: z.string(), storageKey: z.string(), mime: z.string(), width: z.number(), height: z.number(), bytes: z.number() })),
  }),
});
export type EditHistoryEntry = z.infer<typeof EditHistoryEntrySchema>;

/** How a ready static ad can be changed: "live" = text/colour/layout/photo edits (free re-render), "redo" = only a credit-priced new image, "none" = not a static ad. */
export type EditMode = "live" | "redo" | "none";

export function editModeOf(ad: { kind: string; status: string; visualBrief: unknown }): EditMode {
  if (ad.kind !== "static") return "none";
  const vb = (ad.visualBrief ?? {}) as { render?: { path?: unknown }; spec?: unknown };
  if (!vb.spec || typeof vb.spec !== "object") return "none";
  return vb.render?.path === "template" ? "live" : "redo";
}

// ---------------------------------------------------------------------------------------------------------------------
// Style previews (job `style_previews`): small pictures of THIS ad in every other layout it can use, so the Look tab can show
// real thumbnails instead of just names. Same engine renderer as an edit, no AI, and nothing about the ad is changed.

export const STYLE_PREVIEW_JOB_TYPE = "style_previews" as const;
/** Below paid renders and restores: a nice-to-have must never wait in front of, or delay, anything a customer is paying for. */
export const STYLE_PREVIEW_JOB_PRIORITY = 90;
/** A preview job older than this no longer blocks asking again (a lost worker must not stall the picker for good). */
export const STYLE_PREVIEW_INFLIGHT_WINDOW_MS = 10 * 60 * 1000;
/** Width in px of each stored thumbnail (JPEG, height follows the ad's ratio). */
export const STYLE_PREVIEW_WIDTH = 360;

export const StylePreviewPayloadSchema = z.object({
  adId: z.string().min(1),
  previewId: z.string().min(1).max(80).regex(/^[A-Za-z0-9_-]+$/, "letters and digits only"),
  requestedBy: z.string().min(1),
});
export type StylePreviewPayload = z.infer<typeof StylePreviewPayloadSchema>;
export function buildStylePreviewPayload(i: { adId: string; previewId: string; requestedBy: string }): StylePreviewPayload {
  return StylePreviewPayloadSchema.parse(i);
}
export function parseStylePreviewPayload(raw: unknown): StylePreviewPayload {
  return StylePreviewPayloadSchema.parse(raw);
}

export const STYLE_PREVIEW_ERROR_TEXT = {
  not_editable: "This ad can't be previewed in other styles.",
  render_failed: "We couldn't make the previews this time.",
} as const;

/** AdJob.result of a finished `style_previews` job. `version` = the ad's editVersion the pictures were made from; `layouts[].key` = storage key of the JPEG. */
export const StylePreviewResultSchema = z.union([
  z.object({ ok: z.literal(true), previewId: z.string(), version: z.number().int(), ratio: z.string(), layouts: z.array(z.object({ id: z.string(), key: z.string() })) }),
  z.object({ ok: z.literal(false), previewId: z.string(), code: z.enum(["not_editable", "render_failed"]), message: z.string() }),
]);
export type StylePreviewResult = z.infer<typeof StylePreviewResultSchema>;

/** Plain-words summary of a patch for the "here's what I'll change" confirm line. Deterministic (no model text reaches the customer). */
export function describePatch(patch: AdEditPatch, before?: { headline?: string; body?: string | null; cta?: string | null }): string {
  const parts: string[] = [];
  if (patch.headline !== undefined) parts.push(`headline: "${patch.headline}"`);
  if (patch.body !== undefined) parts.push(patch.body === null ? "remove the body text" : `body text: "${patch.body}"`);
  if (patch.cta !== undefined) parts.push(patch.cta === null ? "remove the button text" : `button text: "${patch.cta}"`);
  if (patch.layout) parts.push(`layout: ${patch.layout.replace(/_/g, " ")}`);
  if (patch.imageKey !== undefined) parts.push(patch.imageKey === null ? "no photo" : "a different photo");
  if (patch.accent) parts.push(`accent colour ${patch.accent.toUpperCase()}`);
  if (patch.theme) parts.push(`${patch.theme === "page" ? "light" : patch.theme} background`);
  if (patch.logo) parts.push(patch.logo === "hide" ? "hide the logo" : "show the logo");
  void before;
  return parts.length ? `Change ${parts.join("; ")}.` : "No change.";
}
