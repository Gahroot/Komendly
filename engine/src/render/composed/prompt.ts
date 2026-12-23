// Builds the gpt-image-2 prompt for a fully composed ad. Lean is the production style; detailed kept for A/B.
import type { AdSpec, Ratio } from "../../../../src/lib/ads/contracts";
import type { BrandKit } from "../static/types";
import { sceneFor } from "./scene";
import { isMuddyGrey, normalizeHex } from "../static/color";

export type PromptStyle = "lean" | "detailed";
export const BODY_MAX = 90;

export interface ComposedPromptInput {
  spec: AdSpec;
  brand: Pick<BrandKit, "brandName" | "colors" | "fonts">;
  /** Short labels of the reference images in order, e.g. "product photo". */
  refLabels: string[];
  style: PromptStyle;
  ratio?: Ratio;
  /** Extra instruction after a failed QC. */
  strictNote?: string;
  /** True when the brand has real screenshots (software); enables device scenes. */
  hasScreens?: boolean;
  /** Service business: everyday things it works on may appear even when no reference shows them. */
  service?: boolean;
  /** Alternative scene index offset (diversity regeneration). */
  sceneShift?: number;
}

/**
 * Brand colours for the image model. A desaturated mid grey (isMuddyGrey: e.g. maxteriors' site primary #514F46) is
 * never handed over as a colour to paint with: the model fills whole panels with it and the ad reads as a grey slab.
 * Greys are dropped, the brand's own deep dark (or near-black) becomes the background, and the vivid colours lead.
 */
export function promptColors(brand: ComposedPromptInput["brand"]): Array<{ hex: string; role: string }> {
  const cols = brand.colors.map((c) => ({ hex: (normalizeHex(c.hex) ?? c.hex).toLowerCase(), role: c.role ?? "" }));
  const vivid = cols.filter((c) => !isMuddyGrey(c.hex) && !/^#(f[0-9a-f]){3}$|^#ffffff$/i.test(c.hex) && hslL(c.hex) >= 0.2);
  const darks = cols.filter((c) => hslL(c.hex) < 0.2);
  const hadGrey = cols.some((c) => isMuddyGrey(c.hex));
  const out: Array<{ hex: string; role: string }> = [];
  for (const c of vivid) if (!out.some((o) => o.hex === c.hex)) out.push(c);
  if (hadGrey || darks.length) out.push({ hex: darks.sort((a, b) => hslL(a.hex) - hslL(b.hex))[0]?.hex ?? "#121110", role: "background (deep, near-black)" });
  for (const c of cols) if (!isMuddyGrey(c.hex) && !out.some((o) => o.hex === c.hex)) out.push(c);
  return out.slice(0, 4);
}

function hslL(hex: string): number {
  const h = normalizeHex(hex);
  if (!h) return 0.5;
  const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  return (Math.max(...v) + Math.min(...v)) / 2;
}

function palette(brand: ComposedPromptInput["brand"]): string {
  const cols = promptColors(brand);
  const muddy = brand.colors.some((c) => isMuddyGrey(c.hex));
  return (cols.map((c) => `${c.hex} (${c.role})`).join(", ") || "neutral") + (muddy ? "; no flat grey or taupe panels" : "");
}

/**
 * One ad in three sits on a light ground, so a pack from a dark brand isn't ten dark ads. Uses the brand's own light colour
 * when it has one, else a soft white (neutrals count as on-brand). "" = leave the ground to the model.
 */
export function lightGround(brand: ComposedPromptInput["brand"], index: number): string {
  if (index % 3 !== 1) return "";
  const cols = brand.colors.map((c) => (normalizeHex(c.hex) ?? "").toLowerCase()).filter(Boolean);
  if (!cols.some((h) => hslL(h) < 0.2)) return "";
  const light = cols.filter((h) => hslL(h) > 0.88)[0] ?? "#f7f6f3";
  return `This ad has a LIGHT, bright background (${light}) with dark text; use the dark brand colour only for the text and small accents, never as a panel or highlight behind words.`;
}

function fontFeel(brand: ComposedPromptInput["brand"]): string {
  const f = brand.fonts.map((x) => x.family).filter(Boolean);
  return f.length ? `${f.slice(0, 2).join(" / ")}-style type` : "clean modern sans-serif";
}

function refs(labels: string[]): string {
  return labels.map((l, i) => `image ${i + 1} = ${l}`).join("; ");
}

/** Body copy is rendered only when short enough to stay readable. */
export function renderedBody(spec: AdSpec): string | undefined {
  return spec.body && spec.body.length <= BODY_MAX ? spec.body : undefined;
}

/** No real brand images to show: a believable photo of the offering itself, no invented branded products. */
export const NO_REFS = "No reference images: show what the angle is about as a believable real photo (for a service: the finished work in a real place, e.g. a lit home at dusk or a freshly cleaned room). Do not invent branded products, packaging, apps or gadgets; generic props are fine.";

export function buildComposedPrompt(i: ComposedPromptInput): string {
  const { spec, brand } = i;
  const body = renderedBody(spec);
  const text = [`Headline (exact): "${spec.headline}"`, body ? `Small subline (exact): "${body}"` : "", spec.cta ? `Call to action (exact), as plain text followed by an arrow, never inside a button or pill: "${spec.cta} →"` : ""].filter(Boolean).join("\n");
  if (i.style === "lean") {
    return [
      `Premium ${i.ratio ?? "4:5"} social ad for ${brand.brandName}. Angle: ${spec.angle}. Idea: ${spec.visual.concept}`,
      `Scene (derive the place and moment from the angle): ${sceneFor(spec.index, i.hasScreens, i.sceneShift)}.`,
      i.refLabels.length ? `References: ${refs(i.refLabels)}. Show the real product/photo faithfully. Ignore any words inside the references; never copy them.` : NO_REFS,
      i.hasScreens ? `Any screen shows exactly the reference screenshot, nothing invented.` : `No visible screen UI: any phone or laptop is off or out of frame.`,
      `Never draw the brand name, logo or wordmark (it is added later); a label already on the real product is fine.`,
      !i.refLabels.length ? "" : i.service ? `This is a service: clearly show the real thing it works on (e.g. suitcases for luggage delivery, a roof for a roofer), plain and unbranded.` : `Show only products and devices that appear in the references. Do not invent products, remotes, gadgets or hardware; generic props (furniture, plants, a ladder) are fine.`,
      text,
      `Colours ${palette(brand)}; ${fontFeel(brand)}. ${lightGround(brand, spec.index)}`.trim(),
      `The call to action stands out as strongly as the headline.`,
      `Big headline, lots of space. Keep the top-left corner (18% of width) completely empty.`,
      `No other text at all: no quotes, names, numbers, badges, stars. No people or faces. No other companies’ logos or signage. No frame or border around the ad; fill edge to edge. No charts, graphs or data visuals. No fake app UI: no buttons, pills, notification cards, play buttons, checkboxes, polls or chat bubbles.`,
      i.strictNote ?? "",
    ].filter(Boolean).join("\n");
  }
  return [
    `Design a premium paid-social ad (${i.ratio ?? "4:5"}) for ${brand.brandName}, as a top agency art director would.`,
    `Concept (one clear idea): ${spec.visual.concept}. Angle: ${spec.angle}. Composition: ${sceneFor(spec.index, i.hasScreens, i.sceneShift)}.`,
    `The viewer should feel understood: the headline voices their own moment or private thought.`,
    i.refLabels.length ? `Reference images: ${refs(i.refLabels)}. Use them as the hero, reproduced faithfully. Ignore any words inside them.` : NO_REFS,
    `Never draw the brand name, logo or wordmark; keep the top-left 18% of width plain, the logo is added later.`,
    i.refLabels.length ? `Show only products and devices that appear in the references; no invented products, remotes, gadgets or hardware. Generic props are fine.` : "",
    `Render exactly this text and nothing else, spelled exactly:`,
    text,
    `Typography: ${fontFeel(brand)}; headline large, high contrast, readable at phone size, max 3 lines. CTA as plain text with an arrow or underline, never a button shape.`,
    `Colour: use exact brand colours ${palette(brand)}; one dominant colour, one accent.`,
    `Layout: generous whitespace, one focal point, no clutter.`,
    `Forbidden: extra words, quotes, testimonials, names, fake UI text, buttons, pills, notification cards, chat bubbles, play buttons, numbers, stats, badges, stars, guarantees, watermarks, people or faces, other companies’ logos or signage, frames or borders around the ad.`,
    i.strictNote ?? "",
  ].filter(Boolean).join("\n");
}
