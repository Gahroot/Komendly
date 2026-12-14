// Ozzy Studio: keep videos in the brand's real palette. Pure helpers that find CSS colours (hex, rgb/rgba) in a
// concept.md or a composition's HTML/CSS whose HUE is foreign to the brand (e.g. a violet #7A3FF1 accent in a teal
// brand's video). Tints and shades of a brand colour and neutrals (white, black, greys, off-whites) are always fine.
// The result is a correction note for the builder, never a block: a miss here only costs one rework round.

export interface Lch { L: number; C: number; h: number; a: number; b: number }

const lin = (v: number) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

/** Pure: sRGB 0-255 -> OKLab/OKLCH (h in degrees). */
export function oklch(r: number, g: number, bl: number): Lch {
  const R = lin(r), G = lin(g), B = lin(bl);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const b = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { L, a, b, C: Math.hypot(a, b), h: ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360 };
}

export interface FoundColour { raw: string; hex: string; alpha: number }

const HEX_RE = /(?:#|%23)([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-z_-])/gi;
const RGB_RE = /rgba?\(\s*(\d{1,3}(?:\.\d+)?)\s*[, ]\s*(\d{1,3}(?:\.\d+)?)\s*[, ]\s*(\d{1,3}(?:\.\d+)?)\s*(?:[,/]\s*([\d.]+%?))?\s*\)/gi;

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");

/** Pure: every hex and rgb()/rgba() colour in a text, normalised to #rrggbb with its alpha (0-1). */
export function findColours(text: string): FoundColour[] {
  const out: FoundColour[] = [];
  for (const m of text.matchAll(HEX_RE)) {
    let h = (m[1] ?? "").toLowerCase();
    if (h.length <= 4) h = [...h].map((c) => c + c).join("");
    out.push({ raw: m[0], hex: `#${h.slice(0, 6)}`, alpha: h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1 });
  }
  for (const m of text.matchAll(RGB_RE)) {
    const a = m[4] ? (m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4])) : 1;
    out.push({ raw: m[0], hex: `#${hex2(Number(m[1]))}${hex2(Number(m[2]))}${hex2(Number(m[3]))}`, alpha: Number.isFinite(a) ? a : 1 });
  }
  return out;
}

const rgbOf = (hex: string): [number, number, number] | null => {
  const h = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim())?.[1];
  if (!h) return null;
  const f = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  return [parseInt(f.slice(0, 2), 16), parseInt(f.slice(2, 4), 16), parseInt(f.slice(4, 6), 16)];
};
const lchOf = (hex: string): Lch | null => { const c = rgbOf(hex); return c ? oklch(...c) : null; };

/** Below this OKLCH chroma a colour reads as a neutral (white, black, grey, warm or cool off-white). */
export const NEUTRAL_CHROMA = 0.045;
/** Max hue difference (degrees) for a tint or shade of a brand colour. */
export const HUE_TOLERANCE = 30;

const hueDiff = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };

/** Pure: is this colour a neutral or a tint/shade/near match of a brand colour? */
export function onPalette(hex: string, palette: readonly string[]): boolean {
  const c = lchOf(hex);
  if (!c) return true;
  if (c.C < NEUTRAL_CHROMA || c.L < 0.12 || c.L > 0.97) return true;
  return palette.some((p) => {
    const q = lchOf(p);
    if (!q) return false;
    if (Math.hypot(c.L - q.L, c.a - q.a, c.b - q.b) < 0.08) return true;
    return q.C >= 0.03 && hueDiff(c.h, q.h) <= HUE_TOLERANCE;
  });
}

export interface OffPalette { hex: string; count: number; nearest: string | null }

/** Pure: colours in the text whose hue is foreign to the palette (most used first). Faint ones (alpha < 0.2) are ignored. */
export function offPalette(text: string, palette: readonly string[]): OffPalette[] {
  const pal = palette.filter((p) => rgbOf(p));
  if (!pal.length) return [];
  const counts = new Map<string, number>();
  for (const c of findColours(text)) {
    if (c.alpha < 0.2 || onPalette(c.hex, pal)) continue;
    counts.set(c.hex, (counts.get(c.hex) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([hex, count]) => ({ hex, count, nearest: nearestBrand(hex, pal) }));
}

/** Pure: the brand colour to use instead (the closest coloured one; else the closest of any). */
export function nearestBrand(hex: string, palette: readonly string[]): string | null {
  const c = lchOf(hex);
  if (!c) return null;
  const scored = palette.flatMap((p) => { const q = lchOf(p); return q ? [{ p: p.toLowerCase(), q, d: Math.hypot(c.L - q.L, c.a - q.a, c.b - q.b) }] : []; });
  const coloured = scored.filter((s) => s.q.C >= NEUTRAL_CHROMA);
  const pool = coloured.length ? coloured : scored;
  return pool.sort((a, b) => a.d - b.d)[0]?.p ?? null;
}

/** Pure: the text with every foreign hex/rgb colour swapped for its nearest brand colour (keeps any alpha). */
export function replaceOffPalette(text: string, palette: readonly string[]): string {
  const off = new Map(offPalette(text, palette).map((o) => [o.hex, o.nearest]));
  if (!off.size) return text;
  const swap = (raw: string, hex: string, alpha: number) => {
    const to = off.get(hex);
    if (!to) return raw;
    if (raw.startsWith("rgb")) { const [r, g, b] = rgbOf(to) ?? [0, 0, 0]; return alpha < 1 ? `rgba(${r},${g},${b},${+alpha.toFixed(3)})` : `rgb(${r},${g},${b})`; }
    return `${raw.startsWith("%23") ? "%23" : "#"}${to.slice(1)}${alpha < 1 ? hex2(alpha * 255) : ""}`;
  };
  return text
    .replace(HEX_RE, (raw) => { const f = findColours(raw)[0]; return f ? swap(raw, f.hex, f.alpha) : raw; })
    .replace(RGB_RE, (raw) => { const f = findColours(raw)[0]; return f ? swap(raw, f.hex, f.alpha) : raw; });
}

/** Pure: hex colours the user typed themselves (theirs to use). */
export function userColours(text: string): string[] {
  return findColours(text).map((c) => c.hex);
}

/** Pure: the user asked for colours by name ("make it purple"): their call, so the palette check stays out. */
export function userNamesColours(text: string): boolean {
  // A colour can modify the subject directly, without an instruction like "use green".
  // Avoid matching a name alone (Mint, Blue Sky), or incidental phrases such as "green control room".
  if (/\b(?:mint|forest|sage|olive|emerald|seafoam|sky|baby|royal|navy|powder|ice|cobalt|midnight|dusty|blush|hot|rose|burnt|brick|deep|electric|pastel|pale|bright|light|dark)[ -]+(?:green|blue|pink|red|yellow|orange|purple|violet|gold|teal|gray|grey)\b/i.test(text)) return true;
  const hue = "(purple|violet|lilac|lavender|pink|magenta|red|crimson|orange|yellow|gold(?:en)?|green|lime|teal|turquoise|cyan|blue|navy|indigo|brown|neon|pastel|rainbow|cream|ivory|beige|coral|maroon|burgundy|charcoal)";
  if (new RegExp(`\\b${hue}[ -]+(?:print|camera|product|bottle|label|packaging|box|button|backdrop|wall|landscape|canvas|shirt|dress|jacket|car|lettering|wordmark|headline|logo|end card)\\b`, "i").test(text)) return true;
  return new RegExp(`\\b(colou?rs?|palette|theme|accents?|background|tones?|shades?|make it|make the \\w+|use|in)\\W+(\\w+\\W+){0,3}${hue}\\b|\\b${hue}\\W+(\\w+\\W+){0,2}(colou?rs?|palette|theme|accents?|background|tones?|shades?|look|vibe|text)\\b`, "i").test(text);
}

/** Pure: the brand palette to hold a video to: brand colours plus any hex the user typed; empty = no check. */
export function videoPalette(brandColours: readonly string[], userText: string): string[] {
  if (!brandColours.length || userNamesColours(userText)) return [];
  return [...brandColours, ...userColours(userText)];
}

/** Pure: the correction note for colours outside the palette, or null when everything is on-brand. */
export function paletteNote(off: readonly OffPalette[], palette: readonly string[], where: string): string | null {
  if (!off.length) return null;
  const list = off.slice(0, 6).map((o) => `${o.hex}${o.nearest ? ` (use ${o.nearest} or a tint/shade of it)` : ""}`).join(", ");
  return `Colour: ${where} uses accent colours that aren't in the brand's palette: ${list}. Swap them for the brand's own colours (${[...new Set(palette.map((p) => p.toLowerCase()))].slice(0, 8).join(", ")}), their tints and shades, or neutrals (white, black, greys). Colour that is really in their photos or footage is fine.`;
}
