// plate_overlay: an AI-made, text-free background (the "plate") fills the frame; headline / body / CTA are live HTML text
// set in the brand fonts inside the plate's reserved calm zone, over a brand-tinted scrim whose strength comes from the
// plate's own luminance there (plate.ts) and is re-verified on the rendered pixels (ensurePlateContrast).
import { RATIO_PIXELS } from "../../../../src/lib/ads/contracts";
import { NEUTRAL_DARK, NEUTRAL_LIGHT, normalizeHex, pickTextColor } from "./color";
import { safeZone } from "./layout";
import { B, H, cta, esc, shortBody, type TemplateCtx } from "./templates";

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

/** Brand mark on a neutral chip (it sits on a photo, so never recoloured); no logo file -> the brand name in the brand font. */
function plateLogo(ctx: TemplateCtx): string {
  if (ctx.hideLogo) return "";
  const chip = ctx.palette.dark ? NEUTRAL_DARK : NEUTRAL_LIGHT;
  if (ctx.logoUri) {
    const h = ctx.logoInfo?.aspect && ctx.logoInfo.aspect > 1.6 ? Math.round(160 / ctx.logoInfo.aspect) : 56;
    return `<div class="logo chip" data-key="logo" style="background:${chip}"><img class="logo-img" src="${ctx.logoUri}" alt="" style="height:${Math.max(48, h)}px"/></div>`;
  }
  return `<div class="logo chip" data-key="logo" style="background:${chip}"><span class="wordmark" style="color:${pickTextColor(chip, [ctx.palette.text, NEUTRAL_DARK, NEUTRAL_LIGHT])};font-size:38px">${esc(ctx.brandName)}</span></div>`;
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
  const headline = mark(H(ctx, ctx.headline, 120, "tight"), ink, 3);
  const bodyHtml = body ? mark(B(body, 44), ink, 4.5) : "";
  const ctaHtml = ctx.cta ? mark(cta(ctx, ink), ink, 3) : "";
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
`;
}
