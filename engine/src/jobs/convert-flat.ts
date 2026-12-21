// convert_flat job: "Make this ad editable". An AI-drawn FLAT ad (words baked into the pixels) becomes an editable one:
//   1. ask the vision model where the words are (zone + headline size),
//   2. ONE image edit (through the job's own provider) that erases words, badges, logos and the old "Made with Komendly" pill,
//   3. vision-verify nothing is left (one retry), keep the clean picture as the background,
//   4. render the same words as live text over it (plate_overlay) at every ratio the ad has,
//   5. swap the ad's files + layout spec in ONE transaction. The original files stay in the edit history, so Undo brings them back.
// Contract: src/lib/ads/convert-contract.ts. Every user-fixable problem is an ok:false RESULT (the job still finishes "done", the
// ad is untouched); infra errors throw so the runner's normal retry applies. The image model is never called twice for one
// convertId across retries: the verified plate is stored first, a retry reuses it.
import sharp from "sharp";
import { z } from "zod";
import { AdSpecSchema, RATIOS, type AdSpec, type Ratio } from "../../../src/lib/ads/contracts";
import {
  CONVERT_DAILY_LIMIT_PER_WORKSPACE,
  CONVERT_JOB_TYPE,
  convertAlreadyDone,
  convertFail,
  convertOk,
  isFlatAd,
  parseConvertJobPayload,
  type ConvertErrorCode,
  type ConvertJobPayload,
  type ConvertJobResult,
} from "../../../src/lib/ads/convert-contract";
import { editModeOf } from "../../../src/lib/ads/edit-contract";
import { log } from "../log";
import { transientReason } from "../providers/errors";
import type { AIProvider } from "../providers/types";
import { GEN_SIZE } from "../render/composed/sizes";
import { PLATE_TEMPLATE_ID } from "../render/static/layout";
import { retrofitPlateMeta, type ReadBlock } from "../render/static/retrofit";
import type { PlateMeta } from "../render/static/plate";
import { runKey } from "../storage/keys";
import type { ClaimedJob } from "../queue/queue";
import { PermanentJobError, type JobContext } from "./context";
import { EditFail, commit, getOrNull, historyOf, ratiosOf, renderToRows, sweepObjects, versionOf, type EditDeps, type Json } from "./edit";

export type ConvertDeps = EditDeps;

/** Image edits per conversion: the first try and one stricter retry. */
const MAX_ERASE_TRIES = 2;
/** Mean pixel change (0-255) outside the old text boxes above which the "clean" picture is not the same scene any more. */
const MAX_DRIFT = 25;

// ---------------------------------------------------------------------------------------------------------------------
// prompts + schemas (the experiment's, 20 real ads: 18 clean on the first try)

const Box = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });
const TextRead = z.object({
  textBlocks: z.array(z.object({ role: z.enum(["headline", "subline", "cta", "other"]), text: z.string(), box: Box })).describe("every block of designed ad copy (headline lines, subline, call-to-action text). Bounding boxes as fractions 0-1 of the image width/height from the top-left. NOT logos, NOT the small corner pill/watermark, NOT lettering that is part of a photographed product/sign/screen"),
  overlays: z.array(z.object({ kind: z.enum(["logo", "pill_or_badge", "watermark", "other"]), box: Box })).describe("logo tiles, small pills/badges (e.g. a small 'Made with ...' pill), watermarks laid over the picture"),
  textSide: z.enum(["top", "bottom", "left", "right", "split", "none"]).describe("where the designed copy sits: top, bottom, left column, right column, or split (top and bottom both)"),
  background: z.enum(["light", "dark", "mixed"]),
  hasPhoto: z.boolean().describe("a photographic or rendered scene/product fills part of the picture"),
});
export type TextRead = z.infer<typeof TextRead>;

export const ERASE_PROMPT = [
  "Edit this ad image. Remove every piece of designed ad text (headline, subline, call-to-action text and its arrow) and every badge, pill, label chip, logo tile, logo and watermark that was laid over the picture, including any small pill in the bottom-right corner and any logo in a corner.",
  "Fill each cleared area with the natural continuation of the background around it (same colour, texture, lighting and perspective), so the result looks like a clean photo or clean panel that never had any text on it.",
  "Keep everything else identical: same scene, same objects, same layout, same colours, same framing and positions. Do not add anything: no new text, no new objects, no new logos.",
  "Lettering that is physically printed on a photographed product, packaging, building sign or device screen stays exactly as it is.",
].join("\n");

const Verify = z.object({
  designedText: z.array(z.string()).describe("any words or letters in image 1 that look like overlaid ad copy (headline, subline, button text, caption), including partial or garbled remnants"),
  incidentalText: z.array(z.string()).describe("lettering that belongs to a pictured object: product label, packaging, building sign, device screen"),
  overlayLeft: z.boolean().describe("a logo tile, badge, pill, label chip or watermark is still laid over the picture"),
  ghosting: z.boolean().describe("faint ghost letters, smudges, smears, blurry patches or warped edges are visible where text or overlays were removed (compare with image 2, the original)"),
  addedSomething: z.boolean().describe("image 1 contains a new object, text or logo that is not in the original"),
  sceneChanged: z.boolean().describe("the scene, subject or framing differs noticeably from the original (image 2)"),
  notes: z.string(),
});
export type Verified = z.infer<typeof Verify>;

const b64 = (b: Buffer) => ({ mediaType: "image/png", base64: b.toString("base64") });

/** Vision read of the flat ad: where its words and overlays are. Null when the model's answer is unusable (the conversion goes on without it). */
export async function readText(provider: AIProvider, png: Buffer, signal?: AbortSignal): Promise<{ read: TextRead | null; costMicros: number; latencyMs: number }> {
  const res = await provider.text({
    system: "You locate text and overlays in ad images with precise bounding boxes.",
    prompt: "Image 1 is a finished social ad. Locate the designed ad copy and the overlays. Boxes are fractions 0-1 (x,y = top-left corner; w,h = size) and must tightly enclose the text. Lettering that is physically printed on a photographed product, packaging, building sign or device screen is NOT ad copy: leave it out.",
    jsonSchema: z.toJSONSchema(TextRead) as Record<string, unknown>,
    images: [b64(png)],
    signal,
  });
  const p = TextRead.safeParse(res.json);
  return { read: p.success ? p.data : null, costMicros: res.usage.costMicros, latencyMs: res.usage.latencyMs };
}

/** Pure judgement of a verification read. */
export function verifiedClean(v: Verified | null): boolean {
  return !!v && v.designedText.length === 0 && !v.overlayLeft && !v.ghosting && !v.addedSomething && !v.sceneChanged;
}
/** True when what is left is words/overlays (text_left), as opposed to damage to the picture (erase_failed). */
export function leftoverIsText(v: Verified | null): boolean {
  return !!v && (v.designedText.length > 0 || v.overlayLeft);
}

export async function verifyErased(provider: AIProvider, erased: Buffer, original: Buffer, signal?: AbortSignal): Promise<{ v: Verified | null; ok: boolean; costMicros: number; latencyMs: number }> {
  const res = await provider.text({
    system: "You audit edited ad images strictly. Transcribe exactly what you see.",
    prompt: "Image 1 is an EDITED ad that should have had all designed ad text and all logos/badges/pills/watermarks removed. Image 2 is the original. Check image 1: is any designed ad copy still legible or partly visible? Is any logo tile, badge, pill or watermark still there? Any ghosting or smears where things were removed? Did it add anything or change the scene?",
    jsonSchema: z.toJSONSchema(Verify) as Record<string, unknown>,
    images: [b64(erased), b64(original)],
    signal,
  });
  const p = Verify.safeParse(res.json);
  const v = p.success ? p.data : null;
  return { v, ok: verifiedClean(v), costMicros: res.usage.costMicros, latencyMs: res.usage.latencyMs };
}

/** Mean absolute pixel difference (0-255) between original and edit outside the original text/overlay boxes, at 128x160. */
export async function driftOutside(orig: Buffer, edit: Buffer, boxes: Array<{ x: number; y: number; w: number; h: number }>): Promise<number> {
  const W = 128, H = 160;
  const a = await sharp(orig).resize(W, H, { fit: "fill" }).removeAlpha().raw().toBuffer();
  const b = await sharp(edit).resize(W, H, { fit: "fill" }).removeAlpha().raw().toBuffer();
  let sum = 0, n = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const fx = x / W, fy = y / H;
    if (boxes.some((bx) => fx >= bx.x - 0.03 && fx <= bx.x + bx.w + 0.03 && fy >= bx.y - 0.03 && fy <= bx.y + bx.h + 0.03)) continue;
    for (let c = 0; c < 3; c++) sum += Math.abs(a[(y * W + x) * 3 + c]! - b[(y * W + x) * 3 + c]!);
    n += 3;
  }
  return n ? Math.round((sum / n) * 10) / 10 : 0;
}

// ---------------------------------------------------------------------------------------------------------------------

/** Internal control flow: a user-fixable problem that becomes an ok:false result (the ad is untouched). */
class ConvertFail extends Error {
  constructor(readonly code: ConvertErrorCode) {
    super(code);
  }
}

/** Registered handler (runner.ts HANDLERS). */
export async function convertFlatJob(ctx: JobContext): Promise<unknown> {
  return runConvertFlat(ctx, ctx.job);
}

export async function runConvertFlat(ctx: JobContext, job: ClaimedJob = ctx.job, deps: ConvertDeps = {}): Promise<ConvertJobResult> {
  let payload: ConvertJobPayload;
  try {
    payload = parseConvertJobPayload(job.payload);
  } catch (e) {
    throw new PermanentJobError(`bad convert_flat payload: ${e instanceof Error ? e.message.slice(0, 300) : String(e)}`);
  }
  try {
    return await convertAd(ctx, job, payload, deps);
  } catch (e) {
    if (e instanceof ConvertFail) return convertFail(e.code, payload.convertId);
    // The conversion's own render never produced a usable ad (too long, unreadable over the picture): nothing was changed.
    if (e instanceof EditFail) return convertFail("render_failed", payload.convertId);
    throw e;
  }
}

/** The delivered picture to erase: the 4:5 PNG, else the largest ratio's PNG (JPEG only when there is no PNG). */
export function pickSourceRow<T extends { ratio: string; mime: string; width: number; height: number }>(rows: T[]): T | null {
  const imgs = rows.filter((r) => (RATIOS as readonly string[]).includes(r.ratio) && (r.mime === "image/png" || r.mime === "image/jpeg"));
  if (!imgs.length) return null;
  const pool = imgs.some((r) => r.mime === "image/png") ? imgs.filter((r) => r.mime === "image/png") : imgs;
  return pool.find((r) => r.ratio === "4:5") ?? pool.slice().sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? null;
}

interface Sidecar { meta: PlateMeta }
const SidecarSchema = z.object({ meta: z.object({ zone: z.enum(["top", "bottom", "left"]), frac: z.number(), hpx: z.number().optional() }) });

async function convertAd(ctx: JobContext, job: ClaimedJob, payload: ConvertJobPayload, deps: ConvertDeps): Promise<ConvertJobResult> {
  const { db } = ctx;
  const { convertId } = payload;
  const ad = await db.ad.findUnique({ where: { id: payload.adId }, include: { run: { include: { brandProfile: true } }, assets: true } });
  if (!ad) throw new ConvertFail("not_ready");
  if ((job.workspaceId && job.workspaceId !== ad.workspaceId) || (job.adId && job.adId !== ad.id)) throw new ConvertFail("not_ready");
  const vb = (ad.visualBrief ?? {}) as Json;

  // Idempotent retry: this conversion already landed (the job was retried after the commit): report the same success.
  if (convertAlreadyDone(vb, convertId)) return convertOk(versionOf(vb), convertId);

  if (ad.kind !== "static") throw new ConvertFail("not_flat");
  if (ad.status !== "ready") throw new ConvertFail("not_ready");
  if (editModeOf(ad) === "live" || !isFlatAd(ad)) throw new ConvertFail("not_flat");
  const specParsed = AdSpecSchema.safeParse(vb.spec);
  if (!specParsed.success) throw new ConvertFail("not_flat");
  const baseSpec = specParsed.data;

  // Daily limit (the web route checks first; this is the backstop): every other conversion of this workspace in the last 24 h.
  const since = new Date(ctx.now().getTime() - 24 * 3_600_000);
  const others = await db.adJob.count({ where: { type: CONVERT_JOB_TYPE, workspaceId: ad.workspaceId, createdAt: { gte: since }, id: { not: job.id } } });
  if (others >= CONVERT_DAILY_LIMIT_PER_WORKSPACE) throw new ConvertFail("daily_limit");

  const baseRows = ad.assets.map((a) => ({ id: a.id, ratio: a.ratio, storageKey: a.storageKey, mime: a.mime, width: a.width, height: a.height, bytes: a.bytes }));
  const plateKey = runKey(ad.workspaceId, ad.runId, "ads", ad.id, `plate-c${convertId}.png`);
  const sidecarKey = runKey(ad.workspaceId, ad.runId, "ads", ad.id, `plate-c${convertId}.json`);

  // ---- the clean picture: reuse a verified one from an earlier attempt of this very conversion, else make it ----
  let side: Sidecar | null = null;
  const have = await getOrNull(ctx, sidecarKey);
  if (have && (await getOrNull(ctx, plateKey))) {
    const p = SidecarSchema.safeParse(JSON.parse(have.toString("utf8")));
    if (p.success) side = p.data;
  }
  if (!side) side = await makePlate(ctx, job, ad, baseRows, baseSpec, plateKey, sidecarKey);

  // ---- live text over it: the ad's own words (the Ad text columns), unchanged ----
  const spec: AdSpec = { ...baseSpec, visual: { ...baseSpec.visual, layout: PLATE_TEMPLATE_ID, assetKeys: [plateKey], generateImagery: false } };
  const expiresAt = new Date(ctx.now().getTime() + ctx.config.assetTtlDays * 86_400_000);
  const r = await renderToRows(ctx, job, deps, ad, spec, undefined, null, { plate: side.meta }, baseRows, convertId, expiresAt);
  const uploaded = r.rows.map((x) => x.storageKey);
  const undoUploads = async () => ctx.storage.deleteRunObjects(uploaded).catch(() => undefined);
  if (r.renderMeta.template !== PLATE_TEMPLATE_ID) {
    // The renderer quietly fell back to another layout (the picture could not be loaded): never swap an ad onto that.
    await undoUploads();
    throw new ConvertFail("render_failed");
  }

  // ---- swap, atomically; the original files go into the history entry's `before` (Undo) ----
  const render: Json = { path: "template", mode: "static", template: PLATE_TEMPLATE_ID, convertedFrom: "composed", ...(r.renderMeta.bodyShown !== undefined ? { bodyShown: r.renderMeta.bodyShown } : {}), ...(typeof r.renderMeta.field === "string" ? { field: r.renderMeta.field } : {}) };
  const oldRender = (vb.render ?? null) as Json | null;
  const committed = await commit(ctx, ad.id, {
    mode: "apply",
    editId: convertId,
    by: payload.requestedBy,
    patch: { layout: PLATE_TEMPLATE_ID },
    spec: r.spec,
    overrides: undefined,
    rows: r.rows,
    renderReplace: render,
    extra: { plate: side.meta, converted: { convertId, at: ctx.now().toISOString(), by: payload.requestedBy, plateKey, from: { render: oldRender } } },
    baseVb: vb,
    baseSpec: vb.spec as Json,
    baseRows,
    baseStatus: ad.status,
  });
  if (committed === "stale") {
    // The ad changed while we worked (or a parallel attempt of this very job landed): keep nothing of this attempt's files.
    const fresh = await db.ad.findUnique({ where: { id: ad.id }, select: { visualBrief: true } });
    if (fresh && convertAlreadyDone(fresh.visualBrief, convertId)) return convertOk(versionOf((fresh.visualBrief ?? {}) as Json), convertId);
    const live = await db.adAsset.findMany({ where: { adId: ad.id }, select: { storageKey: true } });
    await sweepObjects(ctx, uploaded, { hist: historyOf(((fresh?.visualBrief ?? {}) as Json)), liveKeys: live.map((x) => x.storageKey) });
    throw new ConvertFail("busy");
  }
  // The sidecar has served its purpose; history entries that fell off the cap lose their objects.
  await ctx.storage.deleteRunObjects([sidecarKey, ...committed.dropped.flatMap((e) => e.before.assets.map((a) => a.storageKey)).filter((k) => !r.rows.some((x) => x.storageKey === k))]).catch(() => undefined);
  log("info", "convert_flat done", { adId: ad.id, convertId, ratios: ratiosOf(r.rows).length, zone: side.meta.zone, hpx: side.meta.hpx });
  return convertOk(committed.version, convertId);
}

/**
 * Reads the words, erases them (one image edit + one stricter retry), verifies, stores the plate + a sidecar.
 * Throws ConvertFail(text_left | erase_failed | not_ready); provider/network errors propagate (the runner retries them).
 */
async function makePlate(ctx: JobContext, job: ClaimedJob, ad: { id: string; workspaceId: string }, baseRows: Array<{ ratio: string; mime: string; width: number; height: number; storageKey: string }>, baseSpec: AdSpec, plateKey: string, sidecarKey: string): Promise<Sidecar> {
  const src = pickSourceRow(baseRows);
  if (!src) throw new ConvertFail("not_ready");
  const raw = await getOrNull(ctx, src.storageKey);
  if (!raw) throw new ConvertFail("not_ready"); // the files were swept: nothing to convert until they are restored
  const { data: orig, info: meta } = await sharp(raw).png().toBuffer({ resolveWithObject: true });
  const imgW = meta.width || src.width, imgH = meta.height || src.height;

  // Where the words are. A failed read only costs the size hint and the "where did the words sit" hint.
  let read: TextRead | null = null;
  try {
    const rd = await readText(ctx.provider, orig, ctx.signal);
    ctx.usage.push({ costMicros: rd.costMicros, latencyMs: rd.latencyMs });
    read = rd.read;
  } catch (e) {
    if (ctx.signal.aborted || transientReason(e) || (e as Error).name === "ProviderUnavailableError") throw e;
  }
  const boxes = read ? [...read.textBlocks.map((b) => b.box), ...read.overlays.map((o) => o.box)] : [];

  const ratio = (RATIOS as readonly string[]).includes(src.ratio) ? (src.ratio as Ratio) : "4:5";
  let erased: Buffer | null = null;
  let strict = "";
  let last: Verified | null = null;
  for (let attempt = 1; attempt <= MAX_ERASE_TRIES; attempt++) {
    let img: Awaited<ReturnType<AIProvider["image"]>>;
    try {
      // ALWAYS through the job context's provider (never a client of our own): its limiter, login and usage metering apply.
      img = await ctx.provider.image({ prompt: ERASE_PROMPT + strict, size: GEN_SIZE[ratio], quality: "medium", references: [b64(orig)], signal: ctx.signal });
    } catch (e) {
      if (ctx.signal.aborted || transientReason(e) || (e as Error).name === "ProviderUnavailableError") throw e;
      throw new ConvertFail("erase_failed"); // a refusal or bad request: asking again would not change the answer
    }
    ctx.usage.push(img.usage);
    const candidate = await sharp(img.png).png().toBuffer();
    const v = await verifyErased(ctx.provider, candidate, orig, ctx.signal);
    ctx.usage.push({ costMicros: v.costMicros, latencyMs: v.latencyMs });
    last = v.v;
    const drift = await driftOutside(orig, candidate, boxes);
    if (v.ok && drift <= MAX_DRIFT) {
      erased = candidate;
      break;
    }
    if (v.ok) last = { designedText: [], incidentalText: [], overlayLeft: false, ghosting: false, addedSomething: false, sceneChanged: true, notes: `drift ${drift}` };
    strict = `\nSTRICT: the previous attempt failed: ${last ? [...last.designedText.map((t) => `text still visible "${t}"`), last.overlayLeft ? "an overlay/logo/pill is still there" : "", last.ghosting ? "ghosting/smears visible" : "", last.addedSomething ? "something was added" : "", last.sceneChanged ? "the scene changed" : ""].filter(Boolean).join("; ") : "unknown"}. Remove ALL text and overlays completely and change nothing else.`;
  }
  if (!erased) throw new ConvertFail(leftoverIsText(last) ? "text_left" : "erase_failed");

  // Zone + headline size from the read and the erased plate's own calm areas.
  const blocks: ReadBlock[] = read ? read.textBlocks : [];
  const showBody = Boolean(baseSpec.body);
  const gray = await sharp(erased).resize(64, 80, { fit: "fill" }).greyscale().raw().toBuffer();
  const rz = retrofitPlateMeta(blocks, gray, 64, 80, showBody, { width: imgW, height: imgH });
  const side: Sidecar = { meta: rz.meta };
  await ctx.storage.put(plateKey, erased, "image/png");
  await ctx.storage.put(sidecarKey, Buffer.from(JSON.stringify(side)), "application/json");
  return side;
}
