// A website's measured colours are mostly its page chrome: the body background, the footer, the greys of borders and small print,
// a dark mode or a white page that is there for reading, not for branding (maxteriors.com sits on #514F46 taupe while its brand is
// the yellow of the logo and the buttons on black). The colours a brand owns are the ones in its logo, its buttons and its headlines.
// This keeps those, one clean near-black and one near-white as neutrals, and drops every muddy grey/taupe and near-duplicate.
import { isMuddyGrey } from "../../render/static/color";

export interface BrandColor { hex: string; role: string; source?: string }
export interface Measured { weight: number; where: string }

function rgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m?.[1]) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function stats(hex: string): { sat: number; light: number } {
  const c = rgb(hex);
  if (!c) return { sat: 0, light: 0.5 };
  const [r, g, b] = c.map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  return { sat: max === 0 ? 0 : (max - min) / max, light: (max + min) / 2 };
}

const close = (a: string, b: string): boolean => {
  const x = rgb(a), y = rgb(b);
  if (!x || !y) return false;
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) < 72;
};

/** A colour a brand can own: clearly coloured, neither washed out nor nearly black/white. */
export function isBrandHue(hex: string): boolean {
  const { sat, light } = stats(hex);
  return sat >= 0.3 && light >= 0.1 && light <= 0.92;
}

/** Pure: the brand's own colours first (logo, then the most used on buttons/headings/links), then one dark and one light neutral. */
export function settleBrandColors(colors: readonly BrandColor[], measured: ReadonlyMap<string, Measured> = new Map(), max = 6): BrandColor[] {
  const weight = (c: BrandColor) => measured.get(c.hex.toLowerCase())?.weight ?? 0;
  const chromatic: BrandColor[] = [];
  const darks: BrandColor[] = [];
  const lights: BrandColor[] = [];
  for (const c of colors) {
    const hex = c.hex.toLowerCase();
    if (!rgb(hex)) continue;
    const { sat, light } = stats(hex);
    if (isBrandHue(hex)) chromatic.push({ ...c, hex });
    else if (isMuddyGrey(hex)) continue;
    else if (light < 0.2) darks.push({ ...c, hex });
    else if (light > 0.9 && sat < 0.3) lights.push({ ...c, hex });
    // mid greys, washed-out tints and the like are page furniture: dropped
  }
  const byUse = (a: BrandColor, b: BrandColor) => (b.source === "logo" ? 1 : 0) - (a.source === "logo" ? 1 : 0) || weight(b) - weight(a);
  const out: BrandColor[] = [];
  for (const c of [...chromatic].sort(byUse)) if (!out.some((o) => close(o.hex, c.hex))) out.push(c);
  const dark = [...darks].sort((a, b) => weight(b) - weight(a))[0];
  const light = [...lights].sort((a, b) => weight(b) - weight(a))[0];
  if (dark) out.push({ ...dark, role: dark.role === "text" ? "text" : "bg" });
  if (light) out.push({ ...light, role: out.some((o) => o.role === "text") ? "bg" : "text" });
  return out.slice(0, max);
}
