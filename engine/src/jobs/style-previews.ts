// style_previews job: small pictures of ONE ad in every other layout it can use, for the Look tab's style picker.
// Same renderer and the same patch rules as `edit_static` (applyEditPatch with {layout}), but NOTHING about the ad changes:
// no rows swapped, no history, no AI call. Thumbnails are JPEGs under version-stamped keys next to the ad's files; the job
// result lists them. A new job (the ad changed, so its version moved) deletes the previous job's pictures.
// Contract: src/lib/ads/edit-contract.ts. A layout that can't render for this ad (no photo, text too long, ...) is just left out.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { AdSpecSchema, type AdSpec, type Ratio } from "../../../src/lib/ads/contracts";
import { HIDDEN_LAYOUT_IDS } from "../../../src/lib/ads/edit-layouts";
import {
  STYLE_PREVIEW_ERROR_TEXT,
  STYLE_PREVIEW_WIDTH,
  StylePreviewResultSchema,
  editModeOf,
  parseStylePreviewPayload,
  type StylePreviewResult,
} from "../../../src/lib/ads/edit-contract";
import { transientReason } from "../providers/errors";
import { TEMPLATE_IDS } from "../render/static/layout";
import { parsePlateMeta } from "../render/static/plate";
import { overridesOf } from "../render/static/overrides";
import type { StaticRenderInput } from "../render/static/types";
import { runKey } from "../storage/keys";
import { buildBrandKit } from "./brandkit";
import { PermanentJobError, type JobContext } from "./context";
import { applyEditPatch, type PatchAsset } from "./edit-patch";
import { defaultRender, isImageMime, loadExtraAssets, noAiProvider, pinFieldOf, ratiosOf, versionOf, type EditDeps, type Json } from "./edit";
import type { ClaimedJob } from "../queue/queue";

/** Two thumbnails whose 16x20 grey versions differ by less than this (0-255, mean per pixel) are the same picture to a customer. */
const SAME_PICTURE = 3;

/** Tiny grey fingerprint of a thumbnail, for telling look-alike layouts apart. */
async function fingerprint(jpg: Buffer): Promise<Buffer> {
  return sharp(jpg).resize(16, 20, { fit: "fill" }).greyscale().raw().toBuffer();
}
const distance = (a: Buffer, b: Buffer): number => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  return sum / a.length;
};

/** Stop adding layouts after this long and return what is ready (the picker shows those; the rest stay as plain names). */
const BUDGET_MS = 120_000;

export async function stylePreviewsJob(ctx: JobContext): Promise<unknown> {
  return runStylePreviews(ctx, ctx.job);
}

const fail = (previewId: string, code: "not_editable" | "render_failed"): StylePreviewResult => ({ ok: false, previewId, code, message: STYLE_PREVIEW_ERROR_TEXT[code] });

export async function runStylePreviews(ctx: JobContext, job: ClaimedJob = ctx.job, deps: EditDeps = {}): Promise<StylePreviewResult> {
  let payload;
  try {
    payload = parseStylePreviewPayload(job.payload);
  } catch (e) {
    throw new PermanentJobError(`bad style_previews payload: ${e instanceof Error ? e.message.slice(0, 300) : String(e)}`);
  }
  const { db } = ctx;
  const ad = await db.ad.findUnique({ where: { id: payload.adId }, include: { run: { include: { brandProfile: true } }, assets: true } });
  if (!ad) return fail(payload.previewId, "not_editable");
  if ((job.workspaceId && job.workspaceId !== ad.workspaceId) || (job.adId && job.adId !== ad.id)) return fail(payload.previewId, "not_editable");
  const vb = (ad.visualBrief ?? {}) as Json;
  if (ad.kind !== "static" || ad.status !== "ready" || editModeOf(ad) !== "live") return fail(payload.previewId, "not_editable");
  const specParsed = AdSpecSchema.safeParse(vb.spec);
  if (!specParsed.success) return fail(payload.previewId, "not_editable");
  const version = versionOf(vb);
  const ratios = ratiosOf(ad.assets);
  const ratio: Ratio = ratios.includes("4:5") ? "4:5" : (ratios[0] ?? "4:5");
  // A converted flat ad (plate_overlay) is built on its own picture; the other layouts are not meant for it.
  if (parsePlateMeta(vb.plate)) return { ok: true, previewId: payload.previewId, version, ratio, layouts: [] };

  const spec = specParsed.data;
  const overrides = overridesOf(vb);
  const workDir = await mkdtemp(path.join(ctx.config.scratchDir, `style-${ad.id}-`));
  const made: Array<{ id: string; key: string }> = [];
  try {
    const brand = await buildBrandKit(ctx.storage, workDir, { extraction: ad.run.extraction, profile: ad.run.brandProfile }, spec.visual.assetKeys);
    const extras = await loadExtraAssets(ctx, ad.workspaceId, workDir, brand, spec.visual.assetKeys, null);
    brand.assets = [...extras, ...brand.assets];
    // The layout the customer is looking at (the renderer may have rotated the planned one for set variety).
    const rendered = (vb.render as { template?: unknown } | undefined)?.template;
    const current = typeof rendered === "string" ? rendered : spec.visual.layout;
    const pinned: AdSpec = rendered && typeof rendered === "string" && spec.visual.layout !== rendered ? { ...spec, visual: { ...spec.visual, layout: rendered } } : spec;
    const assets: PatchAsset[] = brand.assets.map((a) => ({ key: a.key, kind: a.kind, hasFace: a.hasFace, width: a.width, height: a.height }));
    const templates: string[] = [...TEMPLATE_IDS];
    const hidden = new Set<string>(HIDDEN_LAYOUT_IDS);
    const started = Date.now();
    let attempted = 0;
    let skipped = 0;
    const seen: Buffer[] = [];
    for (const layout of templates) {
      if (hidden.has(layout) || layout === current) continue;
      if (ctx.signal.aborted) throw new Error("aborted");
      if (Date.now() - started > BUDGET_MS) break;
      const res = applyEditPatch({ spec: pinned, ...(overrides ? { overrides } : {}), patch: { layout }, assets, templates });
      if (!res.ok) continue; // this ad can't use that layout (no photo, no number, ...): not offered a picture either
      const parsed = AdSpecSchema.safeParse({ ...res.spec, visual: { ...res.spec.visual, generateImagery: false } });
      if (!parsed.success) continue;
      attempted++;
      const input: StaticRenderInput = { spec: parsed.data, brand, ratios: [ratio], workDir, provider: noAiProvider(ctx.provider.name), signal: ctx.signal, usedTemplates: [], usedFields: [], ...(res.overrides ? { overrides: res.overrides } : {}), ...pinFieldOf(vb) };
      try {
        const out = await (deps.render ? deps.render(input) : defaultRender(ctx, input));
        const file = out.files.find((f) => f.ratio === ratio && isImageMime(f.mime) && f.mime === "image/png") ?? out.files.find((f) => f.ratio === ratio && isImageMime(f.mime));
        if (!file) { skipped++; continue; }
        // The renderer quietly swaps a layout it can't do for this ad (no real quote, no number, not enough photos) for another one.
        // That picture would be labelled with the wrong name, so it is left out.
        const drawn = out.reports?.find((x) => typeof x.template === "string")?.template;
        if (typeof drawn === "string" && drawn !== layout) continue;
        const jpg = await sharp(await readFile(file.path)).resize({ width: STYLE_PREVIEW_WIDTH }).jpeg({ quality: 74 }).toBuffer();
        // Several layouts can come out looking the same for one ad (e.g. photo layouts with a single photo): show each look once.
        const print = await fingerprint(jpg);
        if (seen.some((p) => distance(p, print) < SAME_PICTURE)) continue;
        seen.push(print);
        const key = runKey(ad.workspaceId, ad.runId, "ads", ad.id, `style-v${version}-${layout}.jpg`);
        await ctx.storage.put(key, jpg, "image/jpeg");
        made.push({ id: layout, key });
      } catch (e) {
        if (ctx.signal.aborted) throw e;
        if (transientReason(e)) throw e; // network-ish: the runner retries the whole job
        skipped++; // text_overflow, low_contrast, a layout that just doesn't suit this ad: leave it out
      }
    }
    if (made.length === 0 && attempted > 0 && skipped === attempted) return fail(payload.previewId, "render_failed");
    // Earlier previews of this ad (older versions) are no longer shown: delete them, never a key this job just wrote.
    const keep = new Set(made.map((m) => m.key));
    const earlier = await db.adJob.findMany({ where: { adId: ad.id, type: job.type as string, status: "succeeded", id: { not: job.id } }, orderBy: { createdAt: "desc" }, take: 5, select: { result: true } });
    const doomed = earlier.flatMap((j) => {
      const r = StylePreviewResultSchema.safeParse(j.result);
      return r.success && r.data.ok ? r.data.layouts.map((l) => l.key) : [];
    }).filter((k) => !keep.has(k));
    if (doomed.length) await ctx.storage.deleteRunObjects([...new Set(doomed)]).catch(() => undefined);
    return { ok: true, previewId: payload.previewId, version, ratio, layouts: made };
  } catch (e) {
    // Nothing refers to this attempt's pictures yet: do not leave them behind (a retry writes the same keys again).
    if (made.length) await ctx.storage.deleteRunObjects(made.map((m) => m.key)).catch(() => undefined);
    throw e;
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
