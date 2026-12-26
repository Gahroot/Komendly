// Image analysis for the creative scorer (sharp). Cheap proxies computed on tiny downscaled copies; they flag
// likely problems, they do not read the text itself (the vision critique does that on a sample).
import sharp from "sharp";
import type { ImageMetrics } from "../../../src/lib/product-intel/creative";

const at = (b: Uint8Array, i: number) => b[i] ?? 0;
const hexRgb = (h: string): [number, number, number] | null => {
  const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
  const h6 = m?.[1];
  return h6 ? [parseInt(h6.slice(0, 2), 16), parseInt(h6.slice(2, 4), 16), parseInt(h6.slice(4, 6), 16)] : null;
};

export async function imageMetrics(buf: Buffer, brandHex: string[]): Promise<ImageMetrics> {
  const N = 128, band = 8;
  const brand = brandHex.map(hexRgb).filter((c): c is [number, number, number] => !!c);
  const src = sharp(buf);
  const [meta, rgb128] = await Promise.all([
    src.metadata(),
    src.clone().flatten({ background: "#fff" }).resize(N, N, { fit: "fill" }).removeAlpha().raw().toBuffer(),
  ]);
  const from128 = sharp(rgb128, { raw: { width: N, height: N, channels: 3 } });
  const [g, g64, g8, rgb48] = await Promise.all([
    from128.clone().greyscale().raw().toBuffer(),
    from128.clone().resize(64, 64, { fit: "fill" }).greyscale().raw().toBuffer(),
    from128.clone().resize(8, 8, { fit: "fill" }).greyscale().raw().toBuffer(),
    brand.length ? from128.clone().resize(48, 48, { fit: "fill" }).raw().toBuffer() : Promise.resolve(null),
  ]);
  const sorted = Uint8Array.from(g64).sort();
  const p = (q: number) => at(sorted, Math.min(sorted.length - 1, Math.floor(q * sorted.length)));
  const mean = g64.reduce((s, v) => s + v, 0) / g64.length;
  const lumaStd = Math.sqrt(g64.reduce((s, v) => s + (v - mean) ** 2, 0) / g64.length);
  const avg8 = g8.reduce((s, v) => s + v, 0) / g8.length;
  let bits = "";
  for (let i = 0; i < 64; i++) bits += at(g8, i) >= avg8 ? "1" : "0";
  const hash = Array.from({ length: 16 }, (_, i) => parseInt(bits.slice(i * 4, i * 4 + 4), 2).toString(16)).join("");
  let strong = 0, total = 0;
  for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
    if (x >= band && x < N - band && y >= band && y < N - band) continue;
    total++;
    if (Math.abs(at(g, y * N + x + 1) - at(g, y * N + x - 1)) + Math.abs(at(g, (y + 1) * N + x) - at(g, (y - 1) * N + x)) > 90) strong++;
  }
  let brandColorShare: number | null = null;
  if (rgb48) {
    let near = 0;
    for (let i = 0; i < rgb48.length; i += 3) if (brand.some(([r, gg, b]) => Math.hypot(at(rgb48, i) - r, at(rgb48, i + 1) - gg, at(rgb48, i + 2) - b) < 60)) near++;
    brandColorShare = near / (rgb48.length / 3);
  }
  return { width: meta.width ?? 0, height: meta.height ?? 0, lumaRange: p(0.95) - p(0.05), lumaStd, marginInk: total ? strong / total : 0, brandColorShare, hash };
}
