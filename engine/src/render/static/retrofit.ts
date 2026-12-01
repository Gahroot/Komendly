// Retrofit maths for "Make this ad editable": what the vision read of a flat ad tells us about the live text that replaces it.
// Pure (no browser, no AI): the zone the words go in (retrofitZone) and how big the headline was (so the live headline is not tiny).
import { HEADLINE_PX_MAX, HEADLINE_PX_MIN, retrofitZone, type PlateMeta, type RetrofitZone } from "./plate";

export interface ReadBox { x: number; y: number; w: number; h: number }
export interface ReadBlock { role: string; text: string; box: ReadBox }

/** Width every ratio is rendered at: sizes are stored in px at this width. */
export const FRAME_W = 1080;

/**
 * Headline size of the ORIGINAL ad in px at 1080 wide, from the vision boxes: tallest per-line height among the headline
 * blocks (box height / lines), capped by what the box width allows for the longest line (vision boxes are loose).
 * Null when there is no usable headline box.
 */
export function headlineSizePx(blocks: ReadBlock[], img: { width: number; height: number }): number | null {
  const scale = FRAME_W / Math.max(1, img.width);
  let best = 0;
  for (const b of blocks) {
    if (b.role !== "headline" || !(b.box.w > 0) || !(b.box.h > 0)) continue;
    const lines = b.text.split(/\n/).map((l) => l.trim()).filter(Boolean);
    const n = Math.max(1, lines.length);
    const longest = Math.max(1, ...lines.map((l) => l.length));
    const boxH = b.box.h * img.height * scale;
    const boxW = b.box.w * img.width * scale;
    const byHeight = boxH / n / 1.08; // line pitch of a tight headline is ~1.08 x its font size
    const byWidth = boxW / (longest * 0.5); // bold sans averages ~0.5 em per character
    const fs = Math.min(byHeight, byWidth * 1.25);
    if (fs > best) best = fs;
  }
  if (!best) return null;
  return Math.round(Math.min(HEADLINE_PX_MAX, Math.max(HEADLINE_PX_MIN, best)));
}

export interface RetrofitMeta extends RetrofitZone {
  /** Meta stored on the ad (visualBrief.plate): zone, size of the zone, headline size hint. */
  meta: PlateMeta;
}

/**
 * Plate meta for a retrofitted ad. `gray` is the ERASED plate as a grayscale w*h block (64x80 is plenty).
 * `hasBody`: the original showed a subline, so the live ad shows the body too (it sizes the zone).
 */
export function retrofitPlateMeta(blocks: ReadBlock[], gray: Uint8Array | Buffer, w: number, h: number, hasBody: boolean, img: { width: number; height: number }): RetrofitMeta {
  const z = retrofitZone(blocks.map((b) => b.box), gray, w, h, hasBody);
  const hpx = headlineSizePx(blocks, img);
  return { ...z, meta: { ...z.meta, ...(hpx ? { hpx } : {}) } };
}
