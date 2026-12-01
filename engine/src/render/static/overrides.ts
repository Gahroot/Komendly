// Per-ad style overrides for the static template renderer (ad editing, job `edit_static`).
// Stored on Ad.visualBrief.overrides = { accent?, theme?, logo? } (see src/lib/ads/edit-contract.ts).
// Default-off: no overrides -> applyOverrides returns the very same palette object and no template output changes.
import { AA_LARGE, AA_TEXT, NEUTRAL_DARK, NEUTRAL_LIGHT, contrastRatio, isDark, luminance, mix, normalizeHex, pickTextColor, type Palette } from "./color";

export interface StyleOverrides {
  /** 6-digit hex: replaces the brand accent for this ad. */
  accent?: string;
  /** Background family: accent colour, dark, or light page. */
  theme?: "accent" | "dark" | "page";
  /** "hide" removes the logo/wordmark. */
  logo?: "show" | "hide";
}

const THEMES = ["accent", "dark", "page"] as const;

/** Reads Ad.visualBrief.overrides defensively (ignores anything that is not a valid override). undefined = none. */
export function overridesOf(visualBrief: unknown): StyleOverrides | undefined {
  const raw = (visualBrief as { overrides?: unknown } | null)?.overrides;
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const out: StyleOverrides = {};
  if (typeof o.accent === "string" && /^#[0-9a-fA-F]{6}$/.test(o.accent)) out.accent = o.accent.toUpperCase();
  if (typeof o.theme === "string" && (THEMES as readonly string[]).includes(o.theme)) out.theme = o.theme as StyleOverrides["theme"];
  if (o.logo === "hide") out.logo = "hide";
  return Object.keys(out).length ? out : undefined;
}

/** True when the ad was edited by a customer (history or overrides present): its design is theirs, not a fresh pick. */
export function isEditedBrief(visualBrief: unknown): boolean {
  const vb = visualBrief as { edits?: unknown } | null;
  return (Array.isArray(vb?.edits) && vb.edits.length > 0) || overridesOf(visualBrief) !== undefined;
}

/** Card colour on `bg`: buildPalette's tint, nudged away from the text colour when a mid-tone page would leave the text under AA on it. */
function surfaceFor(bg: string, text: string, dark: boolean): string {
  const base = dark ? mix(bg, NEUTRAL_LIGHT, 0.08) : mix(bg, NEUTRAL_DARK, bg === NEUTRAL_LIGHT ? 0.04 : 0.06);
  if (contrastRatio(text, base) >= AA_TEXT) return base;
  const toward = luminance(text) > 0.5 ? NEUTRAL_DARK : NEUTRAL_LIGHT; // more contrast with the text
  for (const t of [0.06, 0.1, 0.14, 0.2]) {
    const s = mix(bg, toward, t);
    if (contrastRatio(text, s) >= AA_TEXT) return s;
  }
  return bg;
}

/** Same formulas as buildPalette's derived fields, for a chosen accent and page background. */
function derive(accent: string, bg: string, text: string): Palette {
  const dark = isDark(bg);
  const muted = contrastRatio(mix(text, bg, 0.3), bg) >= AA_TEXT ? mix(text, bg, 0.3) : text;
  const surface = surfaceFor(bg, text, dark);
  const surfaceText = pickTextColor(surface, [text]);
  const accentText = pickTextColor(accent, [bg, NEUTRAL_LIGHT, NEUTRAL_DARK]);
  const accentOnBg = contrastRatio(accent, bg) >= AA_LARGE ? accent : text;
  return { bg, text, muted, surface, surfaceText, accent, accentText, accentOnBg, dark };
}

/**
 * Palette with the ad's accent / background family applied (every text pair keeps its AA contrast).
 * No accent and no theme -> returns `base` itself (default-off: identical output).
 */
export function applyOverrides(base: Palette, o: StyleOverrides | undefined): Palette {
  const accent = o?.accent ? normalizeHex(o.accent) : null;
  if (!accent && !o?.theme) return base;
  const a = accent ?? base.accent;
  if (!o?.theme) {
    // Accent only: the page stays, accent-derived colours follow the new accent.
    return { ...base, accent: a, accentText: pickTextColor(a, [base.bg, NEUTRAL_LIGHT, NEUTRAL_DARK]), accentOnBg: contrastRatio(a, base.bg) >= AA_LARGE ? a : base.text };
  }
  if (o.theme === "accent") return derive(a, a, pickTextColor(a, [NEUTRAL_LIGHT, NEUTRAL_DARK], 7));
  if (o.theme === "dark") {
    const bg = mix(a, NEUTRAL_DARK, 0.82); // same dark field the templates use
    return derive(a, bg, pickTextColor(bg, [NEUTRAL_LIGHT, base.text]));
  }
  // Light page: the brand's own page when it is light, else white.
  const bg = base.dark ? NEUTRAL_LIGHT : base.bg;
  return derive(a, bg, pickTextColor(bg, [base.text, NEUTRAL_DARK]));
}

/** The template-context flags a set of overrides turns on (accent/theme live in the palette; this is the rest). Empty object when none. */
export function ctxFlags(o: StyleOverrides | undefined): { theme?: NonNullable<StyleOverrides["theme"]>; hideLogo?: true } {
  return { ...(o?.theme ? { theme: o.theme } : {}), ...(o?.logo === "hide" ? { hideLogo: true as const } : {}) };
}
