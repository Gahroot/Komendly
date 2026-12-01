// Fixture for the "existing templates are untouched" proof (plate-golden.test.ts): builds a deterministic TemplateCtx
// for every pre-plate template x ratio x variant. The golden hashes in plate-golden.json were generated from the
// renderer BEFORE plate_overlay existed; any change to what the old templates emit changes a hash.
import { createHash } from "node:crypto";
import { RATIOS, type Ratio } from "../../../../src/lib/ads/contracts";
import { buildPalette } from "./color";
import { buildFontPlan } from "./fonts";
import type { ImageMeta } from "./imagery";
import { TEMPLATE_IDS } from "./layout";
import { renderTemplateHtml, toBullets, type TemplateCtx, type Visual } from "./templates";

const PX = "data:image/png;base64,iVBORw0KGgo=";
const meta = (key: string, w: number, h: number): ImageMeta => ({ key, path: "", uri: PX, kind: "photo", width: w, height: h, hasFace: false, faceBox: null, alpha: false, focal: { x: 0.5, y: 0.5 }, luminance: 0.5, texty: false, flat: false, sourceUrl: `https://ex.com/${key}` });
const visual: Visual = { uri: PX, hasFace: false, generated: false, fit: "cover", aspect: 1.33 };

export const GOLDEN_VARIANTS = [0, 1, 2, 3] as const;

export function goldenCtx(id: string, ratio: Ratio, variant: number): TemplateCtx {
  const colors = [{ hex: "#1A56DB", role: "primary" }, { hex: "#FFFFFF", role: "background" }, { hex: "#111827", role: "text" }];
  const body = variant % 2 === 0 ? "Send them once. We follow up for you." : null;
  return {
    id: id as TemplateCtx["id"], ratio, palette: buildPalette(colors), fonts: buildFontPlan([{ family: "Inter", role: "heading" }], false), brandName: "Acme",
    logoUri: null, logoInfo: null, headline: "Stop chasing invoices at midnight", hook: "I keep forgetting to invoice", body, cta: "Try it free",
    bullets: toBullets(body ?? "One. Two. Three."), quote: { text: "It paid for itself in a week.", source: "acme.com" }, stat: { value: "43%", label: "43% faster payment" },
    visual, images: [meta("a", 1600, 1200), meta("b", 1200, 1600), meta("c", 1400, 1400), meta("d", 1000, 1500)], domain: "acme.com", variant, fullFields: variant === 3 ? ["accent"] : [],
  };
}

export function goldenHashes(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const id of TEMPLATE_IDS) for (const r of RATIOS) for (const v of GOLDEN_VARIANTS) {
    out[`${id}|${r}|${v}`] = createHash("sha1").update(renderTemplateHtml(goldenCtx(id, r, v))).digest("hex");
  }
  return out;
}
