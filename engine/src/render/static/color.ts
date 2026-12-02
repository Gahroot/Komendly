// Colour maths + palette selection with WCAG AA contrast guarantees.
import type { BrandKit } from "./types";

export const NEUTRAL_LIGHT = "#FFFFFF";
export const NEUTRAL_DARK = "#0E0F13";
export const AA_TEXT = 4.5;
export const AA_LARGE = 3;

export function normalizeHex(input: string): string | null {
  const m = input.trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})([0-9a-f]{2})?$/i);
  if (!m || !m[1]) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return `#${h.toUpperCase()}`;
}

function channels(hex: string): [number, number, number] {
  const h = normalizeHex(hex) ?? NEUTRAL_DARK;
  return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

export function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

export function isDark(hex: string): boolean {
  return luminance(hex) < 0.18;
}

/** Mix two colours (t=0 -> a, t=1 -> b). */
export function mix(a: string, b: string, t: number): string {
  const ca = channels(a);
  const cb = channels(b);
  return `#${ca.map((v, i) => Math.round(v + ((cb[i] ?? 0) - v) * t).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

/** HSL lightness and chroma (0..1). */
function hsl(hex: string): { l: number; c: number } {
  const [r, g, b] = channels(hex).map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return { l: (max + min) / 2, c: max - min };
}

/**
 * A desaturated mid grey (HSL lightness 20-60%, chroma <= 12%): as a card, panel or page it reads as a muddy slab
 * (maxteriors' #363636 site grey became #524F46 caption cards and photo_split panels the owner rejected).
 */
export function isMuddyGrey(hex: string): boolean {
  const { l, c } = hsl(hex);
  return l >= 0.2 && l <= 0.6 && c <= 0.12;
}

/** The brand's own dark (first brand colour under 20% lightness that is not itself grey mud), else null. */
function brandDark(all: string[]): string | null {
  return all.find((h) => hsl(h).l < 0.2) ?? null;
}

function saturation(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => v / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max === 0 ? 0 : (max - min) / max;
}

/**
 * Pick the text colour for `background`: first candidate (brand order) that meets
 * `min` contrast, else the neutral with the best contrast.
 */
export function pickTextColor(background: string, candidates: string[], min = AA_TEXT): string {
  for (const c of candidates) {
    const n = normalizeHex(c);
    if (n && contrastRatio(n, background) >= min) return n;
  }
  return contrastRatio(NEUTRAL_LIGHT, background) >= contrastRatio(NEUTRAL_DARK, background) ? NEUTRAL_LIGHT : NEUTRAL_DARK;
}

export interface Palette {
  bg: string;
  text: string;
  muted: string; // secondary text on bg (still AA)
  surface: string; // card colour on bg
  surfaceText: string;
  accent: string; // brand primary
  accentText: string; // text on accent
  accentOnBg: string; // accent usable as text/marks on bg (AA 4.5:1, else the text colour)
  dark: boolean;
}

function byRole(colors: BrandKit["colors"], re: RegExp): string | null {
  for (const c of colors) if (re.test(c.role)) { const n = normalizeHex(c.hex); if (n) return n; }
  return null;
}

/** Brand accent: a vivid brand colour (role primary/accent first, then most saturated), else the logo's vivid hue, else primary. */
function pickAccent(colors: BrandKit["colors"], all: string[], logoVivid: string | null): string | null {
  const vivid = (h: string | null) => !!h && saturation(h) >= 0.3 && luminance(h) > 0.02 && luminance(h) < 0.85;
  const role = byRole(colors, /primary|brand|accent|cta|button/i);
  if (vivid(role)) return role;
  const sat = [...all].sort((a, b) => saturation(b) - saturation(a))[0] ?? null;
  if (vivid(sat)) return sat;
  if (logoVivid && vivid(normalizeHex(logoVivid))) return normalizeHex(logoVivid);
  return role ?? sat;
}

/**
 * Build a contrast-safe palette from brand colours (neutral fallback). `logoOnDark`: the logo only reads on a dark ground
 * (light/vivid ink on transparency, e.g. maxteriors' yellow + white wordmark): with no brand background colour the page
 * is the brand's dark (or a near-black tinted by the accent) instead of white.
 * Pages, cards and panels are never a desaturated mid grey (isMuddyGrey): such a colour becomes the brand's own dark or
 * is deepened toward near-black, so photo cards/panels read as a dark brand surface, not a grey slab.
 */
export function buildPalette(colors: BrandKit["colors"], logoVivid: string | null = null, logoOnDark = false): Palette {
  const all = colors.map((c) => normalizeHex(c.hex)).filter((h): h is string => h !== null);
  const picked = pickAccent(colors, all, logoVivid) ?? "#2F5BFF";
  const deepen = (h: string) => mix(h, NEUTRAL_DARK, 0.65);
  const accent = isMuddyGrey(picked) ? deepen(picked) : picked;
  const roleBg = byRole(colors, /background|^bg|surface|base/i);
  const darkPage = () => brandDark(all) ?? mix(accent, NEUTRAL_DARK, 0.9);
  const bg = roleBg ? (isMuddyGrey(roleBg) ? (brandDark(all.filter((h) => h !== roleBg)) ?? deepen(roleBg)) : roleBg) : logoOnDark ? darkPage() : NEUTRAL_LIGHT;
  const dark = isDark(bg);
  // Headline/body ink: the brand's own text colour when it reaches AA on the page, else white / near-black. Other brand
  // colours (a "secondary" taupe, a muted grey) are never promoted to text: perrdaht's #9A8F84 passed 6.6:1 on black
  // but read as muddy grey headlines and CTAs. The accent is used for text only via accentOnBg, when it passes AA.
  const roleText = byRole(colors, /text|foreground|ink|heading/i);
  const text = pickTextColor(bg, roleText && roleText !== bg ? [roleText] : []);
  const muted = contrastRatio(mix(text, bg, 0.3), bg) >= AA_TEXT ? mix(text, bg, 0.3) : text;
  const surface = dark ? mix(bg, NEUTRAL_LIGHT, 0.08) : mix(bg, NEUTRAL_DARK, bg === NEUTRAL_LIGHT ? 0.04 : 0.06);
  const surfaceText = pickTextColor(surface, [text]);
  const accentText = pickTextColor(accent, [bg, NEUTRAL_LIGHT, NEUTRAL_DARK]);
  // Accent as text (CTA links, highlighted words): only when it reaches AA_TEXT on the page, else the text colour.
  const accentOnBg = contrastRatio(accent, bg) >= AA_TEXT ? accent : text;
  return { bg, text, muted, surface, surfaceText, accent, accentText, accentOnBg, dark };
}
