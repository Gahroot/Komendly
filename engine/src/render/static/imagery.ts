// Real site imagery: analysis (sharp), face-safe crop maths, low-res rules and which
// image-led templates a brand's assets can support. Pure helpers are exported for tests.
import { readFile } from "node:fs/promises";
import sharp, { type Channels, type Sharp } from "sharp";
import { IMAGE_TEMPLATE_IDS, type ImageTemplateId } from "./layout";
import type { BrandKit } from "./types";

export const SRGB_LINEAR = Float64Array.from({ length: 256 }, (_, v) => {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

export { IMAGE_TEMPLATE_IDS, type ImageTemplateId };

export type BrandAsset = BrandKit["assets"][number];
export interface Box { x: number; y: number; width: number; height: number } // normalised 0..1

export interface ImageMeta {
  key: string;
  path: string;
  uri: string;
  kind: BrandAsset["kind"];
  width: number;
  height: number;
  hasFace: boolean;
  faceBox: Box | null;
  alpha: boolean; // transparent cut-out (use as-is, no card)
  focal: { x: number; y: number }; // saliency centroid 0..1
  luminance: number; // mean relative luminance 0..1
  /** Likely has baked-in text (banner/og graphic): never crop; skip for photo layouts. */
  texty: boolean;
  /** Mostly flat colour: useless as a photo. */
  flat: boolean;
  sourceUrl: string;
  textStats?: TextStats;
}

/** Source pixels below this on the frame's long edge are not stretched full-bleed. */
export const MIN_FULLBLEED_EDGE = 800;
export const PHOTO_KINDS: ReadonlyArray<BrandAsset["kind"]> = ["photo", "product", "illustration"];

/** Source pixels that end up covering the frame's long edge with object-fit: cover. */
export function coverSourceEdge(img: { width: number; height: number }, frameW: number, frameH: number): number {
  const s = Math.max(frameW / img.width, frameH / img.height);
  return Math.round(Math.max(frameW, frameH) / s);
}

/** A real photo is never shown larger than this many times its native pixels (beyond it, it reads soft/blurry). */
export const MAX_UPSCALE = 1.5;
/** A cover crop must keep at least this share of the image on each axis (less = "too zoomed in"). */
export const MIN_KEEP = 0.5;

/** Scale factor object-fit: cover needs to fill a box with this image. */
export function coverScale(img: { width: number; height: number }, boxW: number, boxH: number): number {
  return Math.max(boxW / img.width, boxH / img.height);
}

/** Share of the image (0..1) a cover crop keeps on its cropped axis. */
export function coverKeep(img: { width: number; height: number }, boxW: number, boxH: number): number {
  const a = img.width / img.height, b = boxW / boxH;
  return Math.min(a / b, b / a);
}

/** Too few source pixels to fill this frame: under 800px on the long edge, or stretched past MAX_UPSCALE. */
export function isLowRes(img: { width: number; height: number }, frameW: number, frameH: number): boolean {
  return coverSourceEdge(img, frameW, frameH) < MIN_FULLBLEED_EDGE || coverScale(img, frameW, frameH) > MAX_UPSCALE + 1e-9;
}

/** A crawled full-page / phone screenshot (tall capture): shown from its top, like a browser would. App UI images and banners are not. */
export function isPageScreenshot(a: { kind: string; width: number; height: number }): boolean {
  return a.kind === "screenshot" && a.height >= a.width * 1.2;
}

/** What the page needs to place a photo in whatever box it ends up in (img[data-place], applied after text fit). */
export interface PlaceHint {
  focal: { x: number; y: number };
  faceBox: Box | null;
  hasFace: boolean;
  /** Vertical band of the box the face must stay in (e.g. [0, 0.5] = clear of text at the bottom). */
  faceZone?: [number, number];
  /** Page screenshot: top-anchored, sides never cut. */
  page?: boolean;
}

export type Fitted =
  | { mode: "cover"; position: string; window: Box; scale: number }
  /** Whole image at `width` x `height` (<= MAX_UPSCALE x native), centred (page screenshots: top), on a backdrop. */
  | { mode: "framed"; width: number; height: number; scale: number; anchor: "center" | "top" };

/**
 * How a photo fills a box: a focal/face-aware cover crop when that crop keeps enough of the image (MIN_KEEP), keeps a
 * face whole and doesn't stretch the pixels past MAX_UPSCALE; otherwise the whole image, framed at a size its pixels
 * can carry. Faces without a known box are only mildly cropped (>= 80% kept) and never from the top.
 */
export function fitImage(img: { width: number; height: number }, hint: PlaceHint, boxW: number, boxH: number): Fitted {
  const scale = coverScale(img, boxW, boxH);
  const keep = coverKeep(img, boxW, boxH);
  const framed = (anchor: "center" | "top"): Fitted => {
    const s = Math.min(boxW / img.width, boxH / img.height, MAX_UPSCALE);
    return { mode: "framed", width: Math.round(img.width * s), height: Math.round(img.height * s), scale: s, anchor };
  };
  if (hint.page) {
    // Page capture: the top of the page is the point; only its bottom may be cut. Sides kept (>= 90% of the width).
    const sideKeep = (boxW / scale) / img.width;
    if (scale > MAX_UPSCALE + 1e-9 || sideKeep < 0.9) return framed("top");
    return { mode: "cover", position: "50% 0%", window: { x: (1 - sideKeep) / 2, y: 0, width: sideKeep, height: Math.min(1, boxH / scale / img.height) }, scale };
  }
  if (scale > MAX_UPSCALE + 1e-9) return framed("center");
  if (keep < (hint.hasFace && !hint.faceBox ? 0.8 : MIN_KEEP) - 1e-9) return framed("center");
  const p = placeImage({ width: img.width, height: img.height, hasFace: hint.hasFace, faceBox: hint.faceBox, focal: hint.focal }, boxW, boxH, hint.faceZone);
  if (p.fit === "contain") return framed("center");
  return { mode: "cover", position: p.position, window: p.window, scale };
}

/** data-place attribute for an <img> the page places after layout (see fitImage). */
export function placeAttr(hint: PlaceHint): string {
  const j = JSON.stringify({ fx: +hint.focal.x.toFixed(3), fy: +hint.focal.y.toFixed(3), face: hint.faceBox ? [hint.faceBox.x, hint.faceBox.y, hint.faceBox.width, hint.faceBox.height] : null, hf: hint.hasFace ? 1 : 0, ...(hint.faceZone ? { zone: hint.faceZone } : {}), ...(hint.page ? { page: 1 } : {}) });
  return `data-place='${j.replace(/'/g, "&#39;")}'`;
}

export function parsePlaceAttr(raw: string): PlaceHint | null {
  try {
    const o = JSON.parse(raw) as { fx?: number; fy?: number; face?: number[] | null; hf?: number; zone?: [number, number]; page?: number };
    const f = Array.isArray(o.face) && o.face.length === 4 ? { x: o.face[0] ?? 0, y: o.face[1] ?? 0, width: o.face[2] ?? 0, height: o.face[3] ?? 0 } : null;
    return { focal: { x: o.fx ?? 0.5, y: o.fy ?? 0.5 }, faceBox: f, hasFace: o.hf === 1, ...(o.zone ? { faceZone: o.zone } : {}), ...(o.page === 1 ? { page: true } : {}) };
  } catch {
    return null;
  }
}

export interface Placement {
  fit: "cover" | "contain";
  /** CSS object-position, e.g. "42.0% 0.0%". */
  position: string;
  /** Visible source window (normalised) when cover. */
  window: Box;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Cover-crop window for a frame, centred on the focal point. With a face box the window
 * keeps the whole face in frame and, when `faceZone` is given, inside that vertical band of
 * the frame (0..1, e.g. [0, 0.55] = upper part, clear of the text zone). Impossible -> contain.
 * Faces without a box: centre-top (never crops off the top of a head).
 */
export function placeImage(
  img: { width: number; height: number; hasFace: boolean; faceBox: Box | null; focal: { x: number; y: number } },
  frameW: number,
  frameH: number,
  faceZone: [number, number] = [0, 1],
): Placement {
  const s = Math.max(frameW / img.width, frameH / img.height);
  const vw = frameW / s / img.width; // normalised visible width
  const vh = frameH / s / img.height;
  const contain: Placement = { fit: "contain", position: "50% 50%", window: { x: 0, y: 0, width: 1, height: 1 } };
  let x0 = clamp(img.focal.x - vw / 2, 0, 1 - vw);
  let y0 = clamp(img.focal.y - vh / 2, 0, 1 - vh);
  if (img.hasFace && !img.faceBox) {
    x0 = clamp(0.5 - vw / 2, 0, 1 - vw);
    y0 = 0;
  } else if (img.faceBox) {
    const f = img.faceBox;
    const bandTop = vh * faceZone[0];
    const bandH = vh * (faceZone[1] - faceZone[0]);
    if (f.width > vw + 1e-9 || f.height > bandH + 1e-9) return contain;
    x0 = clamp(f.x + f.width / 2 - vw / 2, f.x + f.width - vw, f.x);
    // face must lie within [y0 + bandTop, y0 + bandTop + bandH]
    y0 = clamp(f.y + f.height / 2 - bandTop - bandH / 2, f.y + f.height - bandTop - bandH, f.y - bandTop);
    x0 = clamp(x0, 0, 1 - vw);
    y0 = clamp(y0, 0, 1 - vh);
    if (f.x < x0 - 1e-9 || f.x + f.width > x0 + vw + 1e-9 || f.y < y0 + bandTop - 1e-9 || f.y + f.height > y0 + bandTop + bandH + 1e-9) return contain;
  }
  const px = 1 - vw > 1e-6 ? (x0 / (1 - vw)) * 100 : 50;
  const py = 1 - vh > 1e-6 ? (y0 / (1 - vh)) * 100 : 50;
  return { fit: "cover", position: `${px.toFixed(1)}% ${py.toFixed(1)}%`, window: { x: x0, y: y0, width: vw, height: vh } };
}

/** CSS for an <img> in a slot (faces with no safe crop are contained, never cut). */
export function placeStyle(img: ImageMeta, frameW: number, frameH: number, faceZone?: [number, number]): string {
  const p = placeImage(img, frameW, frameH, faceZone);
  return `object-fit:${p.fit};object-position:${p.position}`;
}

const MIME: Record<string, string> = { jpeg: "image/jpeg", jpg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", avif: "image/avif", svg: "image/svg+xml" };

export interface LoadImageMetaOptions {
  /** Encode the embedding data URI (default true). Callers that only need geometry/focal/textStats pass false. */
  includeUri?: boolean;
  /** Compute min-alpha transparency (default true). Callers that do not use alpha/flat pass false. */
  includeAlpha?: boolean;
}

/** Read + analyse a real asset. Large images are downscaled for embedding (max 2400px). */
export async function loadImageMeta(a: BrandAsset & { faceBox?: Box }, opts: LoadImageMetaOptions = {}): Promise<ImageMeta | null> {
  try {
    const fileBuf = await readFile(a.path);
    const src = sharp(fileBuf, { failOn: "none" });
    const meta = await src.clone().rotate().metadata();
    const width = meta.autoOrient?.width ?? meta.width ?? a.width;
    const height = meta.autoOrient?.height ?? meta.height ?? a.height;
    if (!width || !height) return null;

    const includeUri = opts.includeUri !== false;
    const includeAlpha = opts.includeAlpha !== false;
    const big = Math.max(width, height) > 2400;
    const needsRotate = Boolean(meta.orientation && meta.orientation > 1);
    const canReuseOriginal = !big && !needsRotate && Boolean(meta.format && MIME[meta.format]);

    const alphaPromise = includeAlpha && meta.hasAlpha
      ? src.clone().ensureAlpha().extractChannel(3).stats().then((s) => (s.channels[0]?.min ?? 255) < 250)
      : Promise.resolve(false);
    const thumbPromise = src.clone().rotate().resize(48, 48, { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const textPromise = textStatsFromSharp(src.clone());

    const [alpha, { data, info }, stats] = await Promise.all([alphaPromise, thumbPromise, textPromise]);

    const n = info.width * info.height;
    const lum = new Float64Array(n);
    let lsum = 0;
    for (let i = 0; i < n; i++) {
      const idx = i * 3;
      const v = 0.2126 * SRGB_LINEAR[data[idx] ?? 0]! + 0.7152 * SRGB_LINEAR[data[idx + 1] ?? 0]! + 0.0722 * SRGB_LINEAR[data[idx + 2] ?? 0]!;
      lum[i] = v;
      lsum += v;
    }
    // Saliency: gradient energy, centre-biased; centroid = focal point.
    let wx = 0, wy = 0, wsum = 0;
    for (let y = 1; y < info.height - 1; y++) for (let x = 1; x < info.width - 1; x++) {
      const i = y * info.width + x;
      const g = Math.abs((lum[i + 1] ?? 0) - (lum[i - 1] ?? 0)) + Math.abs((lum[i + info.width] ?? 0) - (lum[i - info.width] ?? 0));
      const cx = x / info.width - 0.5, cy = y / info.height - 0.5;
      const w = g * (1 - Math.min(1, (cx * cx + cy * cy) * 1.6));
      wx += w * (x / info.width); wy += w * (y / info.height); wsum += w;
    }
    const texty = looksTexty({ width, height, sourceUrl: a.sourceUrl, key: a.key }, stats);
    const flat = stats.top2 >= 0.88 || (stats.strong < 0.003 && stats.flat >= 0.9 && stats.top2 >= 0.6);
    const focal = wsum > 0 ? { x: wx / wsum, y: wy / wsum } : { x: 0.5, y: 0.5 };
    let uri = "";
    if (includeUri) {
      const buf = canReuseOriginal
        ? fileBuf
        : big
          ? await src.clone().rotate().resize(2400, 2400, { fit: "inside" }).toFormat(alpha ? "png" : "jpeg", { quality: 90 }).toBuffer()
          : await src.clone().rotate().toBuffer();
      const fmt = big ? (alpha ? "png" : "jpeg") : (meta.format ?? "png");
      uri = `data:${MIME[fmt] ?? "image/png"};base64,${buf.toString("base64")}`;
    }
    return {
      key: a.key, path: a.path, uri,
      kind: a.kind, width, height, hasFace: a.hasFace, faceBox: a.faceBox ?? null, alpha, focal, luminance: lsum / n, sourceUrl: a.sourceUrl, texty, flat, textStats: stats,
    };
  } catch {
    return null;
  }
}

export interface TextStats { strong: number; flat: number; top2: number }

async function textStatsFromSharp(inst: Sharp): Promise<TextStats> {
  const { data, info } = await inst.resize(320, 320, { fit: "inside" }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const w = info.width, h = info.height;
  let strong = 0, flat = 0;
  const hist = new Int32Array(16);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const v = data[row + x] ?? 0;
      hist[v >> 4]!++;
      if (x === 0) continue;
      const d = Math.abs(v - (data[row + x - 1] ?? 0));
      if (d > 70) strong++;
      if (d < 3) flat++;
    }
  }
  const n = w * h;
  let m1 = 0, m2 = 0;
  for (let i = 0; i < 16; i++) {
    const c = hist[i]!;
    if (c >= m1) { m2 = m1; m1 = c; }
    else if (c > m2) m2 = c;
  }
  return { strong: strong / n, flat: flat / n, top2: (m1 + m2) / n };
}

/** Edge/flatness stats at 320px: strong = share of sharp horizontal steps, flat = near-zero steps, top2 = share of the 2 biggest grey buckets. */
export async function imageTextStats(path: string): Promise<TextStats> {
  return textStatsFromSharp(sharp(path, { failOn: "none" }));
}

/**
 * Baked-in text heuristic: banner/og graphics (wide aspect or og/banner file names), or
 * "designed graphic" statistics: flat background with crisp glyph edges.
 */
export function looksTexty(a: { width: number; height: number; sourceUrl: string; key: string }, s: TextStats | null): boolean {
  const name = `${a.sourceUrl} ${a.key}`.toLowerCase();
  if (a.width / a.height >= 1.8) return true;
  if (/(^|[\/_.-])og([-_.]|image)|open-?graph|social|banner|share-?image|twitter-?card/.test(name)) return true;
  return bakedText(s);
}

/** Pixel statistics of a designed graphic with words in it (flat background + crisp glyph edges), whatever its shape or name. */
export function bakedText(s: TextStats | null): boolean {
  return !!s && s.strong >= 0.02 && s.flat >= 0.75;
}

/** Face assets without a face box are only used where they can't be cut (split/contain/card). */
export function fullBleedSafe(a: { hasFace: boolean; faceBox?: Box | null }): boolean {
  return !a.hasFace || !!a.faceBox;
}

export function findBeforeAfter<T extends { key: string; sourceUrl: string }>(assets: T[]): [T, T] | null {
  // Pair by file name: "...-1-Before_1.jpg" <-> "...-1-After_1.jpg" (source URL first, then key).
  const names = (x: T) => [x.sourceUrl.split(/[?#]/)[0]?.split("/").pop() ?? "", x.key.split("/").pop() ?? ""].map((n) => n.toLowerCase());
  for (const b of assets) {
    for (const [i, n] of names(b).entries()) {
      if (!/before/.test(n)) continue;
      const want = n.replace(/before/g, "after");
      const after = assets.find((x) => x !== b && names(x)[i] === want);
      if (after) return [b, after];
    }
  }
  return null;
}

/** Image-led templates this brand's real assets can support (planner hint). */
/**
 * Another brand's sample, shown on this brand's site (komendly.com serves a maxteriors sample ad from /ads/samples/):
 * a /samples/, /examples/, /demo(s)/ or /showcase/ path. Never this brand's own photo.
 */
export function isForeignSample(a: { sourceUrl: string }): boolean {
  let u = a.sourceUrl;
  try { u = decodeURIComponent(u); } catch { /* keep raw */ }
  return /\/(samples?|examples?|demos?|showcase)\//i.test(u);
}

/** Drops sample assets when the brand has anything else (else keeps them, last). */
export function withoutForeignSamples<T extends { sourceUrl: string }>(assets: T[]): T[] {
  const own = assets.filter((a) => !isForeignSample(a));
  return own.length ? own : assets;
}

/**
 * Text-heavy brand graphics (og banners, promo tiles of the brand's own product) can't be photos, but they are real
 * brand UI/marketing a device frame can show. Only for a brand with no usable photo (instead of a generated scene).
 */
export function deviceGraphics<T extends BrandAsset>(assets: T[], texty: (a: T) => boolean = (a) => looksTexty(a, null)): T[] {
  const photos = assets.filter((a) => PHOTO_KINDS.includes(a.kind) && Math.max(a.width, a.height) >= 400 && !texty(a) && !isForeignSample(a));
  if (photos.length) return [];
  return assets.filter((a) => a.kind !== "screenshot" && a.kind !== "icon" && !a.hasFace && a.width >= 600 && !isForeignSample(a) && texty(a));
}

export function imageLayoutsFor(brand: BrandKit): string[] {
  const photos = brand.assets.filter((a) => PHOTO_KINDS.includes(a.kind) && Math.max(a.width, a.height) >= 400 && !looksTexty(a, null) && !isForeignSample(a));
  const bleed = photos.filter((a) => fullBleedSafe(a) && !isLowRes(a, 1080, 1080));
  const out: ImageTemplateId[] = [];
  if (bleed.length) out.push("photo_fullbleed", "photo_caption");
  if (photos.length) out.push("photo_split");
  if (brand.assets.some((a) => a.kind === "product" && Math.max(a.width, a.height) >= 400)) out.push("product_spotlight");
  if (photos.filter((a) => fullBleedSafe(a)).length >= 2) out.push("photo_collage");
  if (brand.assets.some((a) => a.kind === "screenshot" && a.width >= 600) || deviceGraphics(brand.assets).length) out.push("screenshot_device");
  if (findBeforeAfter(photos)) out.push("photo_before_after");
  return IMAGE_TEMPLATE_IDS.filter((id) => out.includes(id));
}

/** Trim flat page margins (screenshots/products) so the content fills the frame. Faces are never touched. */
export async function trimmedDataUri(path: string): Promise<string | null> {
  try {
    const { data, info } = await sharp(path, { failOn: "none" }).rotate().flatten({ background: "#ffffff" }).trim({ threshold: 18 }).raw().toBuffer({ resolveWithObject: true });
    const raw = { width: info.width, height: info.height, channels: info.channels as Channels };
    const box = await detailBoxFromRaw(data, raw);
    const out = await sharp(data, { raw }).extract(box).jpeg({ quality: 90 }).toBuffer({ resolveWithObject: true });
    return out.info.width >= 200 && out.info.height >= 120 ? `data:image/jpeg;base64,${out.data.toString("base64")}` : null;
  } catch {
    return null;
  }
}

function detailBoxFromGrey(data: Buffer, w: number, h: number, W: number, Hh: number): { left: number; top: number; width: number; height: number } {
  const col = new Float64Array(w), row = new Float64Array(h);
  for (let y = 1; y < h; y++) for (let x = 1; x < w; x++) {
    const v = data[y * w + x] ?? 0;
    const g = Math.abs(v - (data[y * w + x - 1] ?? 0)) + Math.abs(v - (data[(y - 1) * w + x] ?? 0));
    const e = g > 24 ? g : 0; // ignore soft gradients
    col[x] = (col[x] ?? 0) + e; row[y] = (row[y] ?? 0) + e;
  }
  const span = (a: Float64Array): [number, number] => {
    const total = a.reduce((s, v) => s + v, 0);
    if (total <= 0) return [0, a.length];
    let acc = 0, lo = 0, hi = a.length;
    for (let i = 0; i < a.length; i++) { acc += a[i] ?? 0; if (acc >= total * 0.04) { lo = i; break; } }
    acc = 0;
    for (let i = a.length - 1; i >= 0; i--) { acc += a[i] ?? 0; if (acc >= total * 0.04) { hi = i + 1; break; } }
    return [lo, hi];
  };
  const [x0, x1] = span(col), [y0, y1] = span(row);
  const sx = W / w, sy = Hh / h, px = W * 0.04, py = Hh * 0.04;
  const left = Math.max(0, Math.floor(x0 * sx - px)), top = Math.max(0, Math.floor(y0 * sy - py));
  const right = Math.min(W, Math.ceil(x1 * sx + px)), bottom = Math.min(Hh, Math.ceil(y1 * sy + py));
  // Keep at least half of each side so the crop never becomes a sliver.
  if (right - left < W * 0.5 || bottom - top < Hh * 0.4) return { left: 0, top: 0, width: W, height: Hh };
  return { left, top, width: right - left, height: bottom - top };
}

async function detailBoxFromRaw(data: Buffer, raw: { width: number; height: number; channels: Channels }): Promise<{ left: number; top: number; width: number; height: number }> {
  const grey = await sharp(data, { raw }).resize(200, 200, { fit: "inside" }).greyscale().raw().toBuffer({ resolveWithObject: true });
  return detailBoxFromGrey(grey.data, grey.info.width, grey.info.height, raw.width, raw.height);
}

/** Saliency crop: rows/cols holding the central 92% of edge energy (drops gradient/flat margins), padded 4%. */
export async function detailBox(buf: Buffer): Promise<{ left: number; top: number; width: number; height: number }> {
  const src = sharp(buf);
  const meta = await src.clone().metadata();
  const W = meta.width ?? 1, Hh = meta.height ?? 1;
  const { data, info } = await src.clone().resize(200, 200, { fit: "inside" }).greyscale().raw().toBuffer({ resolveWithObject: true });
  return detailBoxFromGrey(data, info.width, info.height, W, Hh);
}

/** Row band [top, bottom) of a tall image to show at `aspect` (w/h): most detailed window, top-biased, snapped to whitespace rows. */
export function pickRegion(rowEnergy: Float64Array, widthPx: number, aspect: number): [number, number] {
  const h = rowEnergy.length;
  const win = Math.min(h, Math.round(widthPx / aspect));
  if (win >= h) return [0, h];
  const pre = new Float64Array(h + 1);
  for (let i = 0; i < h; i++) pre[i + 1] = (pre[i] ?? 0) + (rowEnergy[i] ?? 0);
  const step = Math.max(1, Math.round(h / 200));
  let best = 0, bestScore = -1;
  for (let t = 0; t + win <= h; t += step) {
    const e = (pre[t + win] ?? 0) - (pre[t] ?? 0);
    const score = e * (1 - 0.35 * (t / (h - win))); // prefer the top (headline/hero of the page)
    if (score > bestScore) { bestScore = score; best = t; }
  }
  // Snap both edges into a whitespace gap, moving inward only (never cut a text line).
  // Gap = within 10% of the quietest row in the search window; the closest such row to the edge wins.
  const snap = (from: number, to: number): number => {
    const dir = to >= from ? 1 : -1;
    let min = Infinity;
    for (let r = from; r !== to; r += dir) min = Math.min(min, rowEnergy[r] ?? 0);
    for (let r = from; r !== to; r += dir) if ((rowEnergy[r] ?? 0) <= min * 1.1 + 1e-6) return r;
    return from;
  };
  const top = best === 0 ? 0 : snap(best, Math.min(h - 1, best + Math.round(win * 0.15)));
  const end = Math.min(h, best + win);
  const bottom = end >= h ? h : snap(end, Math.max(top + 1, end - Math.round(win * 0.3)));
  return [top, Math.max(top + 1, bottom)];
}

/** Clean region crops for multiple strip aspects, decoding the image and computing row edge energy once. */
export async function regionDataUris(path: string, aspects: number[]): Promise<Array<{ uri: string; aspect: number }>> {
  try {
    if (!aspects.length) return [];
    const { data, info } = await sharp(path, { failOn: "none" }).rotate().flatten({ background: "#ffffff" }).raw().toBuffer({ resolveWithObject: true });
    const W = info.width, Hh = info.height, ch = info.channels as Channels;
    const needed = aspects.filter((aspect) => W / Hh < aspect * 0.9);
    if (!needed.length) return [];
    const rows = new Float64Array(Hh);
    const lumaAt = (idx: number) => ch === 1
      ? (data[idx] ?? 0)
      : Math.round(0.299 * (data[idx] ?? 0) + 0.587 * (data[idx + 1] ?? 0) + 0.114 * (data[idx + 2] ?? 0));
    for (let y = 0; y < Hh; y++) {
      let e = 0;
      const base = y * W * ch;
      let prev = lumaAt(base);
      for (let x = 1; x < W; x++) {
        const cur = lumaAt(base + x * ch);
        e += Math.abs(cur - prev);
        prev = cur;
      }
      rows[y] = e;
    }
    const raw = { width: W, height: Hh, channels: ch };
    return await Promise.all(needed.map(async (aspect) => {
      const [top, bottom] = pickRegion(rows, W, aspect);
      const out = await sharp(data, { raw }).extract({ left: 0, top, width: W, height: bottom - top }).jpeg({ quality: 90 }).toBuffer();
      // Real aspect after whitespace snapping (the page sizes the frame from it, so no distortion).
      return { uri: `data:image/jpeg;base64,${out.toString("base64")}`, aspect: Math.round((W / (bottom - top)) * 1000) / 1000 };
    }));
  } catch {
    return [];
  }
}

/** Clean region crop for strips: tall screenshots cut to a band at `aspect`; others unchanged (null). */
export async function regionDataUri(path: string, aspect: number): Promise<{ uri: string; aspect: number } | null> {
  return (await regionDataUris(path, [aspect]))[0] ?? null;
}
