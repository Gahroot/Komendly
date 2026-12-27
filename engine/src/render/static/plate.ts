// plate_overlay maths: where a plate's calm text zone lands in each ratio, how bright/busy it is, and the
// contrast treatment (ink colour + brand-tinted scrim strength) that makes live text readable on it.
// The geometry / treatment / zone-detection functions are pure (tested without a browser); preparePlate() adds sharp.
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { NEUTRAL_DARK, luminance, mix, normalizeHex, type Palette } from "./color";
import type { Page } from "playwright";
import { regionContrast, unionClip, type ContrastReport, type Rect } from "./contrast-check";

export const PLATE_ZONES = ["top", "bottom", "left"] as const;
export type PlateZone = (typeof PLATE_ZONES)[number];

/** What is stored next to a plate (visualBrief.plate): where its text zone is and how much of the frame it takes. */
export interface PlateMeta {
  zone: PlateZone;
  /** Share of the frame height (top|bottom) or width (left) that is the reserved calm zone, 0..1. */
  frac: number;
  /** Retrofit only: the original flat ad's headline size in px at the 1080 px frame width. The live headline starts at the larger of this and the template default (it still shrinks to fit). */
  hpx?: number;
}

/** WCAG-ish minimums: body 4.5, large headline/CTA 3. The treatment aims for 4.5 on everything and only settles for the floor. */
export const PLATE_CONTRAST = { headline: 3, body: 4.5, want: 4.5 } as const;

/** Zone size the generator asks for, sized for the copy: a headline + CTA needs ~1/3, a body line adds ~8%. Left zones are half the width. */
export function zoneFraction(zone: PlateZone, hasBody: boolean): number {
  if (zone === "left") return 0.52;
  return hasBody ? 0.42 : 0.34;
}

/** Bounds of a stored headline-size hint (px at 1080 wide). */
export const HEADLINE_PX_MIN = 48;
export const HEADLINE_PX_MAX = 176;

export function isPlateZone(v: unknown): v is PlateZone {
  return typeof v === "string" && (PLATE_ZONES as readonly string[]).includes(v);
}

/** Validated plate meta from untrusted JSON (visualBrief.plate), or null. */
export function parsePlateMeta(v: unknown): PlateMeta | null {
  const o = (v ?? null) as { zone?: unknown; frac?: unknown } | null;
  if (!o || !isPlateZone(o.zone)) return null;
  const frac = typeof o.frac === "number" && Number.isFinite(o.frac) ? Math.min(0.7, Math.max(0.2, o.frac)) : zoneFraction(o.zone, true);
  const h = (v as { hpx?: unknown }).hpx;
  return { zone: o.zone, frac, ...(typeof h === "number" && Number.isFinite(h) ? { hpx: Math.round(Math.min(HEADLINE_PX_MAX, Math.max(HEADLINE_PX_MIN, h))) } : {}) };
}

/** object-position that keeps the zone side of the plate in frame when the frame's aspect differs (cover crop). */
export function coverPosition(zone: PlateZone): { x: number; y: number } {
  return zone === "bottom" ? { x: 0.5, y: 1 } : zone === "top" ? { x: 0.5, y: 0 } : { x: 0, y: 0.5 };
}

/** The zone rectangle in output pixels after an object-fit:cover of the plate into the frame, anchored at the zone side. */
export function zoneRect(plate: { width: number; height: number }, frame: { width: number; height: number }, meta: PlateMeta): Rect {
  const s = Math.max(frame.width / plate.width, frame.height / plate.height);
  const sw = plate.width * s, sh = plate.height * s;
  const pos = coverPosition(meta.zone);
  const ox = (frame.width - sw) * pos.x, oy = (frame.height - sh) * pos.y;
  // zone in plate space -> frame space
  const r: Rect = meta.zone === "bottom" ? { x: 0, y: plate.height * (1 - meta.frac), width: plate.width, height: plate.height * meta.frac }
    : meta.zone === "top" ? { x: 0, y: 0, width: plate.width, height: plate.height * meta.frac }
    : { x: 0, y: 0, width: plate.width * meta.frac, height: plate.height };
  const x0 = Math.max(0, ox + r.x * s), y0 = Math.max(0, oy + r.y * s);
  const x1 = Math.min(frame.width, ox + (r.x + r.width) * s), y1 = Math.min(frame.height, oy + (r.y + r.height) * s);
  return { x: Math.round(x0), y: Math.round(y0), width: Math.max(0, Math.round(x1 - x0)), height: Math.max(0, Math.round(y1 - y0)) };
}

export type Rgb = [number, number, number];

const lin = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
export const lum = (p: Rgb): number => 0.2126 * lin(p[0]) + 0.7152 * lin(p[1]) + 0.0722 * lin(p[2]);
const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const rgbOf = (hex: string): Rgb => { const h = (normalizeHex(hex) ?? NEUTRAL_DARK).slice(1); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb; };

/** Contrast that `share` of the pixels reach against `ink` once a scrim of `strength` is laid over them (browser sRGB alpha blend). */
export function scrimmedContrast(px: Rgb[], ink: string, scrim: string, strength: number, share = 0.97): number {
  if (!px.length) return 21;
  const li = luminance(ink);
  const sc = rgbOf(scrim);
  const cs = px.map((p) => ratio(lum([p[0] * (1 - strength) + sc[0] * strength, p[1] * (1 - strength) + sc[1] * strength, p[2] * (1 - strength) + sc[2] * strength]), li)).sort((a, b) => a - b);
  return cs[Math.floor((1 - share) * (cs.length - 1))] ?? 21;
}

export interface Treatment {
  ink: string;
  mode: "none" | "dark" | "light";
  scrim: { color: string; strength: number };
  /** Predicted contrast (97% of zone pixels reach it) and the minimum the copy needs. */
  predicted: number;
  need: number;
  /** True when reading needs a heavier scrim than SCRIM_CAP (the zone is too busy/bright/uneven): the plate should be rejected, the render still reads. */
  failed: boolean;
}

/** Strongest scrim we will lay over a photo (beyond this the plate looks like a flat block). */
const SCRIM_CAP = 0.5;
const SCRIM_MAX = 0.9;

/**
 * Ink + scrim for live text over the zone's pixels. Tries white ink on a dark brand tint and dark ink on a light brand tint;
 * takes the lightest scrim that gives everything 4.5:1 (cap 0.5), else the lightest that reaches the floor (3:1 headline-only, 4.5:1 with body).
 */
export function chooseTreatment(px: Rgb[], i: { accent: string; text: string; hasBody: boolean }): Treatment {
  const floor = i.hasBody ? PLATE_CONTRAST.body : PLATE_CONTRAST.headline;
  const lightInk = luminance(i.text) > 0.6 ? (normalizeHex(i.text) ?? "#FFFFFF") : "#FFFFFF";
  const darkInk = luminance(i.text) < 0.12 ? (normalizeHex(i.text) ?? NEUTRAL_DARK) : NEUTRAL_DARK;
  const tones = [
    { mode: "dark" as const, ink: lightInk, color: mix(i.accent, "#000000", 0.8) },
    { mode: "light" as const, ink: darkInk, color: mix(i.accent, "#FFFFFF", 0.9) },
  ];
  const steps = Array.from({ length: 19 }, (_, k) => k * 0.05);
  type Hit = { mode: "dark" | "light"; ink: string; color: string; s: number; c: number };
  const first = (min: number, cap: number): Hit | null => {
    let best: Hit | null = null;
    for (const t of tones) for (const s of steps) {
      if (s > cap + 1e-9) break;
      const c = scrimmedContrast(px, t.ink, t.color, s);
      if (c >= min) { const h = { ...t, s, c }; if (!best || s < best.s - 1e-9 || (Math.abs(s - best.s) < 0.05 && c > best.c)) best = h; break; }
    }
    return best;
  };
  const hit = first(PLATE_CONTRAST.want, SCRIM_CAP) ?? first(floor, SCRIM_MAX);
  if (hit) {
    return { ink: hit.ink, mode: hit.s === 0 ? "none" : hit.mode, scrim: { color: hit.color, strength: Math.round(hit.s * 100) / 100 }, predicted: Math.round(hit.c * 100) / 100, need: floor, failed: hit.s > SCRIM_CAP + 1e-9 };
  }
  // Unreachable: report the best effort at full strength so the caller can reject the plate.
  const best = tones.map((t) => ({ ...t, c: scrimmedContrast(px, t.ink, t.color, SCRIM_MAX) })).sort((a, b) => b.c - a.c)[0] ?? { ...tones[0]!, c: 1 };
  return { ink: best.ink, mode: best.mode, scrim: { color: best.color, strength: SCRIM_MAX }, predicted: Math.round(best.c * 100) / 100, need: floor, failed: true };
}

/** Mean absolute neighbour difference of a grayscale (0..255) block + its standard deviation: how busy a region is. */
export function busyness(gray: Uint8Array | Buffer, w: number, h: number, rect: Rect): number {
  const x0 = Math.max(0, Math.floor(rect.x)), y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(w - 1, Math.ceil(rect.x + rect.width) - 1), y1 = Math.min(h - 1, Math.ceil(rect.y + rect.height) - 1);
  let grad = 0, n = 0, sum = 0, sum2 = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const v = gray[y * w + x] ?? 0;
    sum += v; sum2 += v * v; n++;
    if (x < x1) grad += Math.abs(v - (gray[y * w + x + 1] ?? 0));
    if (y < y1) grad += Math.abs(v - (gray[(y + 1) * w + x] ?? 0));
  }
  if (!n) return 0;
  const mean = sum / n;
  return grad / (2 * n) + Math.sqrt(Math.max(0, sum2 / n - mean * mean)) * 0.25;
}

/** Calmest of top / bottom / left (by busyness relative to the whole frame) for a plate without stored meta. */
export function detectZone(gray: Uint8Array | Buffer, w: number, h: number, hasBody = true): { meta: PlateMeta; scores: Record<PlateZone, number> } {
  const whole = Math.max(1e-6, busyness(gray, w, h, { x: 0, y: 0, width: w, height: h }));
  const scores = {} as Record<PlateZone, number>;
  for (const z of PLATE_ZONES) {
    const f = zoneFraction(z, hasBody);
    const r: Rect = z === "bottom" ? { x: 0, y: h * (1 - f), width: w, height: h * f } : z === "top" ? { x: 0, y: 0, width: w, height: h * f } : { x: 0, y: 0, width: w * f, height: h };
    scores[z] = Math.round((busyness(gray, w, h, r) / whole) * 1000) / 1000;
  }
  // Top/bottom win ties: left needs the text column to be narrow, which costs headline size.
  const zone = (["bottom", "top", "left"] as const).reduce((a, b) => (scores[b] < scores[a] * 0.9 ? b : a));
  return { meta: { zone, frac: zoneFraction(zone, hasBody) }, scores };
}

/** Zone + size for retrofitting a flat ad: where its original text boxes (fractions 0..1) sat. */
export function zoneFromTextBoxes(boxes: Array<{ x: number; y: number; w: number; h: number }>, hasBody: boolean): PlateMeta {
  const bs = boxes.filter((b) => b.w > 0 && b.h > 0);
  if (!bs.length) return { zone: "bottom", frac: zoneFraction("bottom", hasBody) };
  const x0 = Math.min(...bs.map((b) => b.x)), x1 = Math.max(...bs.map((b) => b.x + b.w));
  const y0 = Math.min(...bs.map((b) => b.y)), y1 = Math.max(...bs.map((b) => b.y + b.h));
  const cy = (y0 + y1) / 2;
  // A tall narrow block hugging the left edge reads as a left column.
  if (x1 <= 0.62 && y1 - y0 > 0.3 && x0 < 0.2) return { zone: "left", frac: Math.min(0.62, Math.max(0.45, x1 + 0.08)) };
  const hf = zoneFraction("bottom", hasBody);
  if (cy >= 0.5) return { zone: "bottom", frac: Math.min(0.55, Math.max(hf, 1 - y0 + 0.04)) };
  return { zone: "top", frac: Math.min(0.55, Math.max(hf, y1 + 0.04)) };
}

/** Busyness of the zone the old copy sat in vs the calmest side of the erased plate. */
export interface RetrofitZone { meta: PlateMeta; from: "text" | "calm"; scores: Record<PlateZone, number>; textZoneScore: number }

/**
 * Zone for a retrofitted (erased) flat ad: the side its old copy sat on, unless that side of the erased plate is clearly
 * busier (a product / subject the old text sat beside) than the calmest side, in which case the calm side wins.
 * `gray` is the erased plate as a grayscale w*h block.
 */
export function retrofitZone(boxes: Array<{ x: number; y: number; w: number; h: number }>, gray: Uint8Array | Buffer, w: number, h: number, hasBody: boolean): RetrofitZone {
  const calm = detectZone(gray, w, h, hasBody);
  const text = zoneFromTextBoxes(boxes, hasBody);
  const whole = Math.max(1e-6, busyness(gray, w, h, { x: 0, y: 0, width: w, height: h }));
  const r: Rect = text.zone === "bottom" ? { x: 0, y: h * (1 - text.frac), width: w, height: h * text.frac } : text.zone === "top" ? { x: 0, y: 0, width: w, height: h * text.frac } : { x: 0, y: 0, width: w * text.frac, height: h };
  const textZoneScore = Math.round((busyness(gray, w, h, r) / whole) * 1000) / 1000;
  const best = calm.scores[calm.meta.zone];
  const keepText = textZoneScore <= best * 1.25 + 0.05;
  return { meta: keepText ? text : calm.meta, from: keepText ? "text" : "calm", scores: calm.scores, textZoneScore };
}

/** Everything the template needs to draw one ratio of a plate ad. */
export interface PlateRender {
  uri: string;
  position: string;
  zone: PlateZone;
  frac: number;
  zoneRect: Rect;
  treatment: Treatment;
  width: number;
  height: number;
  /** Headline size hint of a retrofitted ad (PlateMeta.hpx). */
  hpx?: number;
  /** Mean colour of the text zone as the frame shows it (hex), for choosing decor (CTA underline) that is visible on it. */
  zoneAvg?: string;
}

export interface PlateInput { path: string; width?: number; height?: number; plate?: PlateMeta }

/** Sample the zone of the plate as it will appear in the frame, then choose the text treatment. */
export async function preparePlate(a: PlateInput, frame: { width: number; height: number }, i: { palette: Palette; hasBody: boolean }): Promise<PlateRender> {
  const buf = await readFile(a.path);
  const src = sharp(buf);
  const meta = await src.metadata();
  const pw = meta.width ?? a.width ?? frame.width, ph = meta.height ?? a.height ?? frame.height;
  let pm = a.plate ?? null;
  if (!pm) {
    const g = await src.clone().resize(64, 80, { fit: "fill" }).greyscale().raw().toBuffer();
    pm = detectZone(g, 64, 80, i.hasBody).meta;
  }
  const zr = zoneRect({ width: pw, height: ph }, frame, pm);
  const pos = coverPosition(pm.zone);
  // Sample only the text zone rect from the framed image (single sharp source pipeline, far smaller raw buffer).
  const framed = await src
    .clone()
    .removeAlpha()
    .resize(frame.width, frame.height, { fit: "cover", position: pm.zone === "bottom" ? "south" : pm.zone === "top" ? "north" : "west" })
    .extract({ left: zr.x, top: zr.y, width: Math.max(1, zr.width), height: Math.max(1, zr.height) })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const px: Rgb[] = [];
  const { data, info } = framed;
  for (let y = 0; y < info.height; y += 4) for (let x = 0; x < info.width; x += 4) {
    const k = (y * info.width + x) * info.channels;
    px.push([data[k] ?? 0, data[k + 1] ?? 0, data[k + 2] ?? 0]);
  }
  const treatment = chooseTreatment(px, { accent: i.palette.accent, text: i.palette.text, hasBody: i.hasBody });
  const mime = meta.format === "jpeg" ? "image/jpeg" : meta.format === "webp" ? "image/webp" : "image/png";
  const mean = [0, 1, 2].map((c) => Math.round(px.reduce((s, p) => s + p[c]!, 0) / Math.max(1, px.length)));
  const zoneAvg = `#${mean.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
  return { uri: `data:${mime};base64,${buf.toString("base64")}`, position: `${pos.x * 100}% ${pos.y * 100}%`, zone: pm.zone, frac: pm.frac, zoneRect: zr, treatment, width: pw, height: ph, ...(pm.hpx ? { hpx: pm.hpx } : {}), zoneAvg };
}

/**
 * Post-render check on the real pixels: starts at the predicted scrim and strengthens it until every [data-contrast] text
 * reaches its minimum (3 headline/CTA, 4.5 body). Sets --s / --tz on .ad; the template's scrim reads them.
 */
export async function ensurePlateContrast(page: Page, width: number, height: number, zone: PlateZone, start: number): Promise<ContrastReport | null> {
  const targets = (await page.evaluate(`[...document.querySelectorAll("[data-contrast]")].map((e) => { const r = e.getBoundingClientRect(); return { key: e.dataset.key || "text", x: r.x, y: r.y, width: r.width, height: r.height, color: e.dataset.contrast, min: Number(e.dataset.cmin || 4.5) }; })`)) as Array<Rect & { key: string; color: string; min: number }>;
  if (!targets.length) return null;
  const clip = unionClip(targets, width, height);
  // Solid part of the scrim reaches 56px past the text block's far edge.
  const far = zone === "bottom" ? height - Math.min(...targets.map((t) => t.y)) : zone === "top" ? Math.max(...targets.map((t) => t.y + t.height)) : Math.max(...targets.map((t) => t.x + t.width));
  const dim = zone === "left" ? width : height;
  const tz = Math.min(100, ((far + 56) / dim) * 100);
  let s = Math.max(0, start);
  for (;;) {
    await page.evaluate(`(() => { const a = document.querySelector(".ad"); a.style.setProperty("--s", "${s.toFixed(2)}"); a.style.setProperty("--tz", "${tz.toFixed(1)}%"); document.body.classList.add("measuring"); })()`);
    const png = await page.screenshot({ type: "png", clip, animations: "disabled" });
    await page.evaluate(`document.body.classList.remove("measuring")`);
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    const contrast: Record<string, number> = {};
    let ok = true;
    for (const t of targets) {
      const c = regionContrast(data, info.width, info.height, info.channels, { x: t.x - clip.x, y: t.y - clip.y, width: t.width, height: t.height }, t.color);
      contrast[t.key] = Math.round(c * 100) / 100;
      if (c < t.min) ok = false;
    }
    if (ok || s >= SCRIM_MAX) return { scrim: Math.round(s * 100) / 100, contrast, ok };
    s = Math.min(SCRIM_MAX, s + 0.08);
  }
}
