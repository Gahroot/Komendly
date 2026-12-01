// plate_overlay: an AI-made, text-free background (the "plate") fills the frame; headline / body / CTA are live HTML text
// set in the brand fonts inside the plate's reserved calm zone, over a brand-tinted scrim whose strength comes from the
// plate's own luminance there (plate.ts) and is re-verified on the rendered pixels (ensurePlateContrast).
import { RATIO_PIXELS } from "../../../../src/lib/ads/contracts";
import { NEUTRAL_DARK, NEUTRAL_LIGHT, contrastRatio, mix, normalizeHex } from "./color";
import { safeZone } from "./layout";
import { logoHeight, logoLegibility } from "./logo";
import { B, H, esc, shortBody, type TemplateCtx } from "./templates";

/** Body copy shown on a plate ad: up to this many chars (the composed path rendered up to 90). */
export const PLATE_BODY_MAX = 120;

function rgb(hex: string): string {
  const h = (normalizeHex(hex) ?? NEUTRAL_DARK).slice(1);
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).join(" ");
}

/** Mark the first text element of an H()/B()/cta() snippet for the post-render contrast check. */
function mark(html: string, color: string, min: number): string {
  return html.replace(/^<(h1|p|div) /, `<$1 data-contrast="${color}" data-cmin="${min}" `);
}

/** A logo must reach this legibility (share of its ink at 3:1) on its chip, or it is left off rather than shown as a dark square. */
const LOGO_READS = 0.6;

/**
 * Brand mark on a neutral chip (it sits on a photo, so never recoloured). The chip is chosen by what the logo itself reads on
 * (light logo -> dark chip, dark logo -> light chip); a self-contained tile needs none; a logo that reads on neither is left
 * out. No logo file -> the brand name in the brand font on a light chip.
 */
export function plateLogo(ctx: TemplateCtx): string {
  if (ctx.hideLogo) return "";
  if (!ctx.logoUri) {
    return `<div class="logo chip" data-key="logo" style="background:${NEUTRAL_LIGHT}"><span class="wordmark" style="color:${NEUTRAL_DARK};font-size:42px">${esc(ctx.brandName)}</span></div>`;
  }
  const info = ctx.logoInfo;
  const size = logoHeight(88, info?.aspect);
  // Tiny square favicon: a tile plus the brand name (the name is what the mark alone cannot say).
  if (info?.tiny && ctx.brandName.replace(/[^\p{L}]/gu, "").length >= 4) {
    return `<div class="logo chip lockup" data-key="logo" style="background:${NEUTRAL_LIGHT}"><img class="logo-img" src="${ctx.logoUri}" alt="" style="height:${Math.round(size * 0.78)}px;border-radius:8px"/><span class="wordmark" style="color:${NEUTRAL_DARK};font-size:40px">${esc(ctx.brandName)}</span></div>`;
  }
  // A fully opaque mark carries its own background and reads on anything.
  if (info?.opaque) {
    return `<div class="logo tile" data-key="logo"><img class="logo-img" src="${ctx.logoUri}" alt="" style="height:${size}px;border-radius:12px"/></div>`;
  }
  const onLight = info ? logoLegibility(info, NEUTRAL_LIGHT) : 1;
  const onDark = info ? logoLegibility(info, NEUTRAL_DARK) : 1;
  if (info && Math.max(onLight, onDark) < LOGO_READS) return "";
  const chip = onLight >= onDark ? NEUTRAL_LIGHT : NEUTRAL_DARK;
  return `<div class="logo chip" data-key="logo" data-chip="${chip}" style="background:${chip}"><img class="logo-img" src="${ctx.logoUri}" alt="" style="height:${Math.round(size * 0.78)}px"/></div>`;
}

/** Largest headline size the plate template asks for (px at 1080 wide); the fit pass shrinks it to the room. */
export const PLATE_HEADLINE_MAX = 120;
const CTA_MAX = 54;

/**
 * The CTA as a clear, readable link: large bold text with a thick underline in the brand accent (or the ink colour when the
 * accent would not show on this picture). Deliberately not a filled button: ads must not draw fake UI (Meta policy, QC rule).
 */
function plateCta(ctx: TemplateCtx): string {
  const pr = ctx.plate;
  if (!ctx.cta || !pr) return "";
  const ink = pr.treatment.ink;
  const bg = pr.zoneAvg ? mix(pr.zoneAvg, pr.treatment.scrim.color, pr.treatment.scrim.strength) : ink === "#FFFFFF" ? NEUTRAL_DARK : NEUTRAL_LIGHT;
  const under = contrastRatio(ctx.palette.accent, bg) >= 2.5 ? ctx.palette.accent : ink;
  const max = ctx.ratio === "1:1" ? CTA_MAX - 6 : CTA_MAX;
  return `<div class="cta pcta" data-contrast="${ink}" data-cmin="3" data-key="cta" data-fit="body" data-max="${max}" data-min="30" style="color:${ink};--u:${under}">${esc(ctx.cta)}<span class="arrow">→</span></div>`;
}

export function plateBody(ctx: TemplateCtx): string {
  const pr = ctx.plate;
  if (!pr) return "";
  const { width: W, height: Hh } = RATIO_PIXELS[ctx.ratio];
  const z = safeZone(ctx.ratio);
  const t = pr.treatment;
  const ink = t.ink;
  const sc = `rgb(${rgb(t.scrim.color)} / var(--s))`;
  const clear = `rgb(${rgb(t.scrim.color)} / 0)`;
  const dir = pr.zone === "bottom" ? "to top" : pr.zone === "top" ? "to bottom" : "to right";
  const scrim = `linear-gradient(${dir}, ${sc} 0%, ${sc} var(--tz), ${clear} calc(var(--tz) + 24%))`;
  const body = shortBody(ctx.body, PLATE_BODY_MAX);
  const headline = mark(H(ctx, ctx.headline, Math.max(PLATE_HEADLINE_MAX, pr.hpx ?? 0), "tight"), ink, 3);
  const bodyHtml = body ? mark(B(body, 44), ink, 4.5) : "";
  const ctaHtml = plateCta(ctx);
  const bar = `<div class="bar" style="background:${ctx.palette.accent}"></div>`;
  // Reserved zone on the frame (px) -> room for the text block inside the safe area, minus a breathing margin.
  const zr = pr.zoneRect;
  let tzStyle: string;
  let safeStyle = "";
  let inner: string;
  if (pr.zone === "left") {
    const colW = Math.max(360, zr.width - z.x - 40);
    safeStyle = `right:${W - z.x - colW}px;`;
    tzStyle = "flex:0 1 auto;max-height:100%";
    inner = `${plateLogo(ctx)}<div class="grow"></div><div class="tz" data-box data-key="textzone" style="${tzStyle}">${bar}${headline}${bodyHtml}${ctaHtml}</div><div class="grow"></div>`;
  } else if (pr.zone === "top") {
    const room = Math.max(300, zr.y + zr.height - z.top - 28);
    tzStyle = `max-height:${room}px`;
    inner = `<div class="tz" data-box data-key="textzone" style="${tzStyle}">${bar}${headline}${bodyHtml}${ctaHtml}</div><div class="grow"></div>${plateLogo(ctx)}`;
  } else {
    const room = Math.max(300, Hh - z.bottom - zr.y - 28);
    tzStyle = `max-height:${room}px`;
    inner = `${plateLogo(ctx)}<div class="grow"></div><div class="tz" data-box data-key="textzone" style="${tzStyle}">${bar}${headline}${bodyHtml}${ctaHtml}</div>`;
  }
  return `<img class="full plate" src="${pr.uri}" alt="" style="object-fit:cover;object-position:${pr.position}"/>
  <div class="full scrim" style="background:${scrim}"></div>
  <div class="safe" data-plate-zone="${pr.zone}" style="color:${ink};${safeStyle}">${inner}</div>`;
}

export function plateCss(ctx: TemplateCtx): string {
  const s = ctx.plate?.treatment.scrim.strength ?? 0.5;
  const zr = ctx.plate?.zoneRect;
  const dim = ctx.plate?.zone === "left" ? RATIO_PIXELS[ctx.ratio].width : RATIO_PIXELS[ctx.ratio].height;
  const extent = zr ? (ctx.plate?.zone === "left" ? zr.width : zr.height) : dim * 0.4;
  const tz = Math.min(100, Math.round((extent / dim) * 100));
  return `
.ad{--s:${s};--tz:${tz}%}
.measuring [data-contrast]{color:transparent!important;text-shadow:none!important}
.scrim{pointer-events:none}
img.full.plate{position:absolute;inset:0;width:100%;height:100%}
.tz{display:flex;flex-direction:column;gap:28px;min-height:0;overflow:hidden}
.tz .bar{width:110px;height:12px}
.logo.chip .wordmark{line-height:1}
.logo.chip.lockup{gap:16px;padding:10px 20px 10px 12px}
.pcta{border-bottom:8px solid var(--u,currentColor);padding-bottom:14px;font-weight:800;letter-spacing:-0.015em}
.measuring .pcta{border-bottom-color:transparent!important}
`;
}
