// Places the real logo crisply (min ~14% of frame width) in a corner that touches no ad text.
// Text boxes come from the vision read-back; the pixel check also rejects busy corners.
// When the logo would lack contrast it gets a soft, feathered shade of its best-contrast tone and a matching shadow: never a box.
import sharp, { type OverlayOptions } from "sharp";
import { crispLogo, shortBrandName, wordmark } from "./logo-source";

type Corner = "tl" | "tr" | "bl" | "br";
export interface Box { x: number; y: number; w: number; h: number } // fractions 0-1
interface Region { left: number; top: number; width: number; height: number }
export const LOGO_MIN_W = 0.14;
export const BUSY_STD = 45;

async function regionStats(img: Buffer, r: Region): Promise<{ std: number; lum: number }> {
  const s = await sharp(img).extract(r).greyscale().stats();
  const c = s.channels[0];
  return { std: c?.stdev ?? 99, lum: c?.mean ?? 128 };
}

function lumOf(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m?.[1]) return 128;
  const n = parseInt(m[1], 16);
  return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
}

/** Brand colour that contrasts most with the logo, else black/white. */
export function chipColour(logoLum: number, brandHexes: string[]): string {
  const best = [...brandHexes].sort((a, b) => Math.abs(lumOf(b) - logoLum) - Math.abs(lumOf(a) - logoLum) || a.localeCompare(b))[0];
  if (best && Math.abs(lumOf(best) - logoLum) >= 90) return best;
  return logoLum > 128 ? "#111111" : "#ffffff";
}

/** Share of logo pixels (luminances) that differ from a ground by at least `min` (legible against it). */
export function legibleShare(lums: number[], groundLum: number, min = 70): number {
  if (!lums.length) return 1;
  return lums.filter((l) => Math.abs(l - groundLum) >= min).length / lums.length;
}

/**
 * Chip colour for a logo with mixed tones (e.g. white icon + dark lettering): the candidate (brand colours,
 * near-white, near-black) against which the most logo pixels stay legible. Mean luminance alone picks a
 * black chip for such logos and hides the dark lettering.
 */
export function chipForLogo(lums: number[], brandHexes: string[]): string {
  const cands = [...brandHexes, "#ffffff", "#111111"];
  return [...cands].sort((a, b) => legibleShare(lums, lumOf(b)) - legibleShare(lums, lumOf(a)) || a.localeCompare(b))[0] ?? "#ffffff";
}

/** True when region r (pixels) overlaps any text box (fractions), with a small margin. */
export function hitsText(r: Region, W: number, H: number, boxes: Box[], margin = 0.015): boolean {
  return boxes.some((b) => {
    const x0 = (b.x - margin) * W, y0 = (b.y - margin) * H, x1 = (b.x + b.w + margin) * W, y1 = (b.y + b.h + margin) * H;
    return r.left < x1 && r.left + r.width > x0 && r.top < y1 && r.top + r.height > y0;
  });
}

/** Dimensions and sampled opaque-pixel luminances from a single raw decode of the logo. */
async function logoMetrics(logo: Buffer): Promise<{ width: number; height: number; lums: number[] }> {
  const { data, info } = await sharp(logo).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const lums: number[] = [];
  const step = Math.max(1, Math.floor(data.length / info.channels / 20000)) * info.channels; // sample <= ~20k px
  for (let i = 0; i < data.length; i += step) {
    const a = data[i + 3] ?? 0;
    if (a < 128) continue;
    lums.push(0.299 * (data[i] ?? 0) + 0.587 * (data[i + 1] ?? 0) + 0.114 * (data[i + 2] ?? 0));
  }
  return { width: info.width || 1, height: info.height || 1, lums };
}

/**
 * The shade behind the logo runs the full width, so a headline beside the logo came out greyed. When text shares that band, this
 * returns mask stops that end the shade between the logo and the text; "" = nothing in the way, keep the full-width shade.
 */
export function shadeFade(logo: Region, band: { left: boolean; top: number; bottom: number }, W: number, H: number, boxes: Box[]): string {
  const near = boxes.filter((b) => b.y * H < band.bottom && (b.y + b.h) * H > band.top);
  if (!near.length) return "";
  const pct = (px: number) => Math.min(1, Math.max(0, px / W));
  const stop = (o: number, white: boolean) => `<stop offset="${o.toFixed(4)}" stop-color="${white ? "#fff" : "#000"}"/>`;
  const feather = W * 0.08;
  if (band.left) {
    const inner = logo.left + logo.width;
    const beside = near.map((b) => b.x * W).filter((x) => x >= logo.left + logo.width * 0.6);
    const end = Math.min(inner + feather, ...beside);
    return stop(pct(Math.min(inner, end - feather / 2)), true) + stop(pct(end), false);
  }
  const beside = near.map((b) => (b.x + b.w) * W).filter((x) => x <= logo.left + logo.width * 0.4);
  const end = Math.max(logo.left - feather, ...beside);
  return stop(pct(end), false) + stop(pct(Math.max(logo.left, end + feather / 2)), true);
}

function rawRegionStats(grey: Buffer, width: number, height: number, r: Region): { std: number; lum: number } {
  const x0 = Math.max(0, Math.min(width, Math.round(r.left)));
  const y0 = Math.max(0, Math.min(height, Math.round(r.top)));
  const x1 = Math.max(x0, Math.min(width, Math.round(r.left + r.width)));
  const y1 = Math.max(y0, Math.min(height, Math.round(r.top + r.height)));
  let n = 0;
  let sum = 0;
  let sumSq = 0;
  for (let y = y0; y < y1; y++) {
    const row = y * width;
    for (let x = x0; x < x1; x++) {
      const v = grey[row + x] ?? 0;
      sum += v;
      sumSq += v * v;
      n++;
    }
  }
  if (!n) return { std: 99, lum: 128 };
  const mean = sum / n;
  const variance = Math.max(0, sumSq / n - mean * mean);
  return { std: Math.sqrt(variance), lum: mean };
}

export async function overlayLogo(ad: Buffer, logoPath: string | null, opts: { topLeftEmpty?: boolean; brandHexes?: string[]; textBoxes?: Box[]; brandName?: string; headingFont?: string; domain?: string } = {}): Promise<{ png: Buffer; corner: Corner | null; chip: boolean; box: Box | null; kind: "file" | "wordmark" | null }> {
  const real = await crispLogo(logoPath);
  if (!real && !opts.brandName) return { png: ad, corner: null, chip: false, box: null, kind: null };
  const adDecoded = await sharp(ad).greyscale().raw().toBuffer({ resolveWithObject: true });
  const W = adDecoded.info.width || 1024;
  const H = adDecoded.info.height || 1024;
  const adGrey = adDecoded.data;
  const pad = Math.round(W * 0.045);
  const sample = rawRegionStats(adGrey, W, H, { left: 0, top: 0, width: W, height: H });
  // Wordmark colour contrasts with the ad overall; replaced only if a corner chip is needed.
  const trimmed = real?.png ?? (await wordmark(shortBrandName(opts.brandName ?? "", opts.domain), opts.headingFont, Math.round(W * 0.22), sample.lum > 128 ? "#111111" : "#ffffff"));
  const { width: tmW, height: tmH, lums: logoLums } = await logoMetrics(trimmed);
  const aspect = tmW / tmH;
  const boxes = opts.textBoxes ?? [];
  const corners: Corner[] = ["tl", "tr", "bl", "br"];
  // Always place a logo. Preference: text-free calm corner > text-free busy corner (chip) > least-bad corner, smaller.
  for (const scale of [1, 0.8, 0.65]) {
    const minW = real ? 0 : W * 0.16;
    const lw = Math.round(Math.max(minW, Math.min(real?.nativeW ?? Number.POSITIVE_INFINITY, scale * Math.min(W * 0.24, Math.max(W * LOGO_MIN_W, Math.min(W * 0.24, W * 0.12 * aspect))))));
    const { data: logo, info: logoInfo } = await sharp(trimmed).resize({ width: lw }).png().toBuffer({ resolveWithObject: true });
    const lh = logoInfo.height || Math.round(lw / aspect);
    const cp = Math.round(W * 0.018);
    const box = (c: Corner): Region => ({ left: c[1] === "l" ? pad : W - pad - lw - 2 * cp, top: c[0] === "t" ? pad : H - pad - lh - 2 * cp, width: lw + 2 * cp, height: lh + 2 * cp });
    const stats = corners.map((c) => { const r = box(c); return { c, free: !hitsText(r, W, H, boxes), ...rawRegionStats(adGrey, W, H, r) }; });
    const free = stats.filter((s) => s.free && !(s.c === "tl" && opts.topLeftEmpty === false));
    const last = scale === 0.65;
    // Same corner across a set: top-left unless it is busy (std >= BUSY_STD) or holds text.
    const calm = free.find((s) => s.c === "tl" && s.std < BUSY_STD) ?? [...free].sort((a, b) => a.std - b.std)[0] ?? (last ? [...stats].sort((a, b) => a.std - b.std)[0] : undefined);
    if (!calm) continue;
    const r = box(calm.c);
    let cachedSil: { dark: boolean; buf: Buffer } | null = null;
    for (const forceChip of [false, true]) {
      // Chip only when contrast needs it (low luminance difference, textured ground, or touching text).
      const chip = forceChip || legibleShare(logoLums, calm.lum) < 0.85 || calm.std > 35 || !calm.free;
      const layers: OverlayOptions[] = [];
      let mark = logo;
      if (chip) {
        // Tone: whichever of near-white / near-black keeps most of the logo's pixels legible (mixed logos: the majority wins).
        const dark = legibleShare(logoLums, 14) >= legibleShare(logoLums, 241);
        const rgb = dark ? "10,11,14" : "255,255,255";
        const strength = forceChip ? 0.78 : 0.66;
        // A feathered edge shade (like a photo's own vignette) across the full width behind the corner: no visible shape.
        const top = calm.c[0] === "t";
        const gh = Math.min(H, Math.round(pad + r.height + H * 0.1));
        const fade = shadeFade(r, { left: calm.c[1] === "l", top: top ? 0 : H - gh, bottom: top ? gh : H }, W, H, boxes);
        const gl = `<linearGradient id="g" x1="0" y1="${top ? 0 : 1}" x2="0" y2="${top ? 1 : 0}"><stop offset="0" stop-color="rgb(${rgb})" stop-opacity="${strength}"/><stop offset="0.45" stop-color="rgb(${rgb})" stop-opacity="${(strength * 0.55).toFixed(2)}"/><stop offset="1" stop-color="rgb(${rgb})" stop-opacity="0"/></linearGradient>`;
        layers.push({ input: Buffer.from(`<svg width="${W}" height="${gh}" xmlns="http://www.w3.org/2000/svg"><defs>${gl}${fade ? `<linearGradient id="h" x1="0" y1="0" x2="1" y2="0">${fade}</linearGradient><mask id="m"><rect width="${W}" height="${gh}" fill="url(#h)"/></mask>` : ""}</defs><rect width="${W}" height="${gh}" fill="url(#g)"${fade ? ' mask="url(#m)"' : ""}/></svg>`), left: 0, top: top ? 0 : H - gh });
        // A soft shadow of the mark's own silhouette in the same tone (reused if forceChip retries at this scale).
        const pad2 = 20;
        if (r.left + cp - pad2 >= 0 && r.top + cp - pad2 >= 0 && r.left + cp + logoInfo.width + pad2 <= W && r.top + cp + logoInfo.height + pad2 <= H) {
          if (!cachedSil || cachedSil.dark !== dark) {
            const extRaw = await sharp(logo).extend({ top: pad2, bottom: pad2, left: pad2, right: pad2, background: { r: 0, g: 0, b: 0, alpha: 0 } }).raw().toBuffer({ resolveWithObject: true });
            const sil: Buffer = await sharp({ create: { width: logoInfo.width + pad2 * 2, height: logoInfo.height + pad2 * 2, channels: 4, background: dark ? "#0a0b0e" : "#ffffff" } })
              .composite([{ input: extRaw.data, raw: extRaw.info, blend: "dest-in" }])
              .blur(7).png().toBuffer();
            cachedSil = { dark, buf: sil };
          }
          layers.push({ input: cachedSil.buf, left: r.left + cp - pad2, top: r.top + cp - pad2 });
        }
        mark = logo;
      }
      layers.push({ input: mark, left: r.left + cp, top: r.top + cp });
      const out = await sharp(ad).composite(layers).png().toBuffer();
      // Blank check: the placed mark must be visible (e.g. not a white logo on a white ground).
      // Short-circuit forceChip first so we skip decoding the full PNG when the result is accepted unconditionally.
      if (!forceChip && (await regionStats(out, r)).std < 12) continue;
      return { png: out, corner: calm.c, chip, box: { x: r.left / W, y: r.top / H, w: r.width / W, h: r.height / H }, kind: real ? "file" : "wordmark" };
    }
  }
  return { png: ad, corner: null, chip: false, box: null, kind: null };
}
