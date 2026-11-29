// Ad templates filled with a visitor's brand (pure). Same 4 layouts and 3 sizes as the plain SVG templates
// (templates.ts), drawn as SVG with the brand's colors, name, logo and draft copy. Text stays live so it can be edited.
// Review and event slots keep [brackets]: we never write a review or an event for a business.
import { TEMPLATE_LAYOUTS, TEMPLATE_SIZES, type AdTemplateSize } from "./templates";
import { textOn } from "./brand-preview";

export interface TemplateBrand { name: string; colors: string[]; logoUrl: string | null; imageUrl: string | null }
export interface TemplateCopy { headline: string; line: string; cta: string }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);

/** Greedy word wrap by an estimated glyph width (0.55 em). Max `lines`; the last line keeps what fits. */
export function wrapLines(text: string, fontSize: number, width: number, lines: number): string[] {
  const perLine = Math.max(6, Math.floor(width / (fontSize * 0.55)));
  const out: string[] = [];
  let cur = "";
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${w}` : w;
    if (next.length <= perLine) cur = next;
    else { if (cur) out.push(cur); cur = w.slice(0, perLine); if (out.length === lines) break; }
  }
  if (cur && out.length < lines) out.push(cur);
  return out.slice(0, lines);
}

export function brandColors(b: TemplateBrand): { main: string; dark: string; light: string } {
  const main = b.colors[0] ?? "#1f4fd1";
  const dark = b.colors.find((c) => textOn(c) === "#ffffff" && c !== main) ?? "#141414";
  const light = b.colors.find((c) => textOn(c) === "#111111" && c !== main) ?? "#f6f4ef";
  return { main, dark, light };
}

function textBlock(lines: string[], x: number, y: number, size: number, fill: string, weight = 700, anchor = "start"): string {
  return lines.map((l, i) => `<text x="${x}" y="${y + i * size * 1.15}" font-family="Inter, Helvetica, Arial, sans-serif" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(l)}</text>`).join("");
}

/** One filled template as an SVG string. */
export function brandedTemplateSvg(layout: string, size: AdTemplateSize, b: TemplateBrand, copy: TemplateCopy): string {
  const { w, h } = size;
  const { main, dark, light } = brandColors(b);
  const pad = Math.round(w * 0.08);
  const inner = w - pad * 2;
  const logo = b.logoUrl ? `<image href="${esc(b.logoUrl)}" x="${pad}" y="${pad}" width="${Math.round(w * 0.16)}" height="${Math.round(w * 0.16)}" preserveAspectRatio="xMinYMid meet"/>` : "";
  const nameY = pad + Math.round(w * 0.16) + Math.round(w * 0.05);
  const name = textBlock([b.name], pad, nameY, Math.round(w * 0.035), "currentColor", 600);
  const ctaH = Math.round(w * 0.09);
  const ctaW = Math.min(inner, Math.round(copy.cta.length * w * 0.032 + w * 0.12));
  const cta = (bg: string, y: number) => `<rect x="${pad}" y="${y}" width="${ctaW}" height="${ctaH}" rx="${ctaH / 2}" fill="${bg}"/>${textBlock([copy.cta], pad + ctaW / 2, y + ctaH * 0.64, Math.round(w * 0.04), textOn(bg), 700, "middle")}`;
  const big = Math.round(w * (h > w * 1.5 ? 0.1 : 0.085));
  const mid = Math.round(w * 0.045);
  let body = "";
  if (layout === "offer") {
    body = `<rect width="${w}" height="${h}" fill="${main}"/><g color="${textOn(main)}">${logo}${name}</g>`
      + textBlock(wrapLines(copy.headline, big, inner, 4), pad, h * 0.45, big, textOn(main), 800)
      + textBlock(wrapLines(copy.line, mid, inner, 3), pad, h * 0.45 + big * 4.4, mid, textOn(main), 400)
      + cta(dark, h - pad - ctaH);
  } else if (layout === "photo-headline") {
    const barH = Math.round(h * 0.34);
    const photo = b.imageUrl ? `<image href="${esc(b.imageUrl)}" x="0" y="0" width="${w}" height="${h - barH}" preserveAspectRatio="xMidYMid slice"/>` : `<rect width="${w}" height="${h - barH}" fill="${light}"/>${textBlock(["[Your best job photo]"], w / 2, (h - barH) / 2, mid, dark, 600, "middle")}`;
    body = `<rect width="${w}" height="${h}" fill="${dark}"/>${photo}<rect y="${h - barH}" width="${w}" height="${barH}" fill="${main}"/>`
      + textBlock(wrapLines(copy.headline, big * 0.8, inner, 2), pad, h - barH + pad + big * 0.6, big * 0.8, textOn(main), 800)
      + textBlock([b.name], pad, h - pad * 0.8, mid, textOn(main), 600);
  } else if (layout === "review") {
    body = `<rect width="${w}" height="${h}" fill="${light}"/><g color="${dark}">${logo}${name}</g>`
      + textBlock(["★★★★★"], pad, h * 0.38, big, main, 400)
      + textBlock(wrapLines("“[Paste a real review from a customer here.]”", big * 0.75, inner, 4), pad, h * 0.38 + big * 1.4, big * 0.75, dark, 700)
      + textBlock(["[Customer first name], [town]"], pad, h * 0.38 + big * 5, mid, dark, 400)
      + cta(main, h - pad - ctaH);
  } else {
    body = `<rect width="${w}" height="${h}" fill="${dark}"/><rect x="${pad / 2}" y="${pad / 2}" width="${w - pad}" height="${h - pad}" rx="${pad / 2}" fill="none" stroke="${main}" stroke-width="${Math.max(4, w * 0.008)}"/><g color="#ffffff">${logo}${name}</g>`
      + textBlock(wrapLines(copy.headline, big, inner, 3), pad, h * 0.45, big, "#ffffff", 800)
      + textBlock(["[Date] · [Time] · [Place]"], pad, h * 0.45 + big * 3.6, mid, main, 600)
      + cta(main, h - pad - ctaH);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
}

export const BRAND_TEMPLATE_LAYOUTS = TEMPLATE_LAYOUTS;
export const BRAND_TEMPLATE_SIZES = TEMPLATE_SIZES;
