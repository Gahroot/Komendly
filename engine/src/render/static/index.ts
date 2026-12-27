// Static ad renderer: HTML/CSS templates -> Playwright Chromium screenshots at exact pixel sizes.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import sharp from "sharp";
import type { AdSpec, Ratio } from "../../../../src/lib/ads/contracts";
import { RATIO_PIXELS } from "../../../../src/lib/ads/contracts";
import type { UsageMeter } from "../../providers/types";
import { buildPalette, type Palette } from "./color";
import { applyOverrides, ctxFlags } from "./overrides";
import { buildFontPlan } from "./fonts";
import { analyzeLogo, logoWantsDark } from "./logo";
import { inPageFit, type FitReport } from "./fit";
import { PLATE_TEMPLATE_ID, extractNumber, isImageTemplateId, matchTemplate, requestedTemplate, resolveTemplate, type TemplateId } from "./layout";
import { ensurePlateContrast, preparePlate, type PlateRender } from "./plate";
import { ensureImageContrast, type ContrastReport } from "./contrast-check";
import { chooseImages } from "./image-select";
import { deviceGraphics, imageLayoutsFor, isForeignSample, isPageScreenshot, looksTexty, loadImageMeta, regionDataUri, trimmedDataUri, type ImageMeta, type PlaceHint } from "./imagery";
import { placeImages, type Placement } from "./place-page";
import { sceneSubject, verifyScene } from "./scene-check";
import { fieldOf, renderTemplateHtml, toBullets, type TemplateCtx, type Visual } from "./templates";
import type { BrandKit, RenderedFile, RenderStaticAd, StaticRenderInput, StaticRenderResult } from "./types";

export type { BrandKit, RenderedFile, StaticRenderInput, StaticRenderResult } from "./types";
export { IMAGE_TEMPLATE_IDS, TEMPLATE_IDS, type ImageTemplateId, type TemplateId } from "./layout";
export { imageLayoutsFor } from "./imagery";

export const MAX_FILE_BYTES = 30 * 1024 * 1024;

export class StaticRenderError extends Error {
  constructor(
    readonly code: "text_overflow" | "file_too_large" | "low_contrast",
    message: string,
    readonly details: { ratio: Ratio; template: TemplateId; overflow?: string[] },
  ) {
    super(message);
    this.name = "StaticRenderError";
  }
}

export interface RatioReport {
  ratio: Ratio;
  template: TemplateId;
  fit: FitReport;
  /** Text-over-image check (image-led templates): final scrim strength + measured contrast. */
  contrast?: ContrastReport;
  /** Real asset keys used in this ratio. */
  assetKeys?: string[];
  /** Background field family this ad used (accent/dark/page/photo). */
  field?: string;
  /** Whether the spec's body copy is visible in the render (null when the spec has no body). */
  bodyShown?: boolean | null;
  /** How each photo was placed in its real box (cover crop or framed at <= 1.5x native). */
  placements?: Placement[];
}

/** Normalised start of the body, matched against the page text to tell whether the layout showed it. */
export function bodyProbe(body: string | null | undefined): string | null {
  const n = (body ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return n ? n.slice(0, 28).trim() : null;
}

export interface DetailedStaticRenderResult extends StaticRenderResult {
  template: TemplateId;
  reports: RatioReport[];
  /** Effective palette used to render this ad (avoids re-running analyzeLogo in the caller). */
  palette?: Record<string, unknown>;
  /** Generated imagery failed (provider error/limit/moderation): the ad was rendered without it. */
  imageError?: string;
}

const IMAGE_MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".gif": "image/gif", ".avif": "image/avif" };

async function dataUri(path: string): Promise<string> {
  const mime = IMAGE_MIME[extname(path).toLowerCase()] ?? "image/png";
  return `data:${mime};base64,${(await readFile(path)).toString("base64")}`;
}

/** Imagery prompt: supporting visuals only. Never people, faces, text, logos or UI. */
export function buildImageryPrompt(spec: AdSpec, palette: Palette, retryNote = ""): string {
  const subject = sceneSubject(spec);
  return [
    `A purely photographic image with absolutely no writing in it. Subject: ${subject}`,
    `Clean, modern, premium editorial look, natural light, shallow depth of field, uncluttered composition with calm negative space.`,
    `Colour mood that harmonises with ${palette.accent} and ${palette.bg}.`,
    `Strictly NO people, NO faces, NO hands, NO human figures.`,
    `Strictly NO text, letters, numbers, prices, words, signage, posters, packaging print, logos, watermarks, labels, screens with UI, or user interfaces; any sign, screen or label is blank or out of frame.`,
    retryNote,
  ].filter(Boolean).join(" ");
}

function imageSize(ratios: Ratio[]): string {
  return ratios.some((r) => r !== "1:1") ? "1024x1536" : "1024x1024";
}

function quoteFrom(spec: AdSpec): TemplateCtx["quote"] {
  const c = spec.claims[0];
  if (!c) return null;
  let source = c.sourceUrl;
  try { source = new URL(c.sourceUrl).hostname.replace(/^www\./, ""); } catch { /* keep raw */ }
  const text = c.claim.replace(/^["“”'\s.…]+|["“”'\s]+$/g, "").trim();
  if (isQuoteFragment(text)) return null;
  return { text, source };
}

/** A quote that starts mid-sentence or is cut off (QC flags these; fall back to quote_thought). */
export function isQuoteFragment(text: string): boolean {
  const t = text.trim();
  if (t.length < 12) return true;
  if (/^[a-z]/.test(t)) return true;
  if (/^(and|but|or|so|because|which|that|to|of|with|for|than|as)\b/i.test(t)) return true;
  if (/(\.\.\.|…)$/.test(t) || /^(\.\.\.|…)/.test(text.trim())) return true;
  if (!/[.!?)"”]$/.test(t) && t.split(/\s+/).length > 6 && /\b(and|the|to|a|of|with|for|our|my|in)$/i.test(t)) return true;
  return false;
}

function statFrom(spec: AdSpec): TemplateCtx["stat"] {
  for (const c of spec.claims) {
    const value = extractNumber(c.claim);
    if (value) return { value, label: c.claim };
  }
  return null;
}

const TEXT_ALTS: TemplateId[] = ["minimal_type", "quote_thought", "offer_card", "pain_list", "ui_card", "hero_product", "stat_card"];

/** Layouts whose headline carries the ad; a photo is optional decoration. */
const TEXT_LED: ReadonlySet<string> = new Set(["minimal_type", "quote_thought", "founder_note", "offer_card", "pain_list"]);

/** Field families already used 3 times in the set. */
function fullFields(used: string[]): string[] {
  return [...new Set(used)].filter((f) => used.filter((u) => u === f).length >= 3).sort();
}

function fitFor(kind: BrandKit["assets"][number]["kind"]): Visual["fit"] {
  return kind === "photo" || kind === "illustration" ? "cover" : "contain";
}

/** Placement hint for a real asset shown through a Visual (trimmed screenshots/products: centre, page captures: top). */
async function visualHint(a: BrandKit["assets"][number], trimmed: boolean, load: (a: BrandKit["assets"][number]) => Promise<ImageMeta | null>): Promise<PlaceHint> {
  if (isPageScreenshot(a)) return { focal: { x: 0.5, y: 0 }, faceBox: null, hasFace: a.hasFace, page: true };
  const m = trimmed ? null : await load(a);
  return { focal: m?.focal ?? { x: 0.5, y: 0.5 }, faceBox: m?.faceBox ?? null, hasFace: a.hasFace };
}

async function pickVisuals(spec: AdSpec, brand: BrandKit, load: (a: BrandKit["assets"][number]) => Promise<ImageMeta | null>): Promise<{ real: Visual | null; scene: Visual | null }> {
  const wanted = spec.visual.assetKeys
    .map((k) => brand.assets.find((a) => a.key === k))
    .filter((a): a is BrandKit["assets"][number] => a !== undefined && !isForeignSample(a));
  // No (resolvable) keys: use the brand's own crisp screenshots/products, faces excluded. A text-led layout planned without
  // a photo never gets a product picture: it was a random product in a cropped band ("photo shows a TV, not the hoodie").
  const textLed = TEXT_LED.has(requestedTemplate(spec));
  if (!wanted.length) {
    const fallback = brand.assets.filter((a) => !a.hasFace && (a.kind === "screenshot" || (a.kind === "product" && !textLed)) && a.width >= 600)
      .sort((a, b) => b.width * b.height - a.width * a.height);
    const pick = fallback[Math.abs(spec.index) % Math.max(1, fallback.length)];
    if (pick) wanted.push(pick);
  }
  // Faces can only be shown uncropped (small), so prefer a face-free screenshot/product for the hero slot.
  const faceFree = (a: BrandKit["assets"][number]) => !a.hasFace && (a.kind === "screenshot" || a.kind === "product") && a.width >= 600;
  const first = wanted.find((a) => !a.hasFace) ?? brand.assets.filter((a) => faceFree(a) && !(textLed && a.kind === "product")).sort((a, b) => b.width * b.height - a.width * a.height)[0] ?? wanted[0];
  // Full-bleed scenes only from photos/illustrations without faces (screenshots would be cropped).
  const sceneAsset = wanted.find((a) => !a.hasFace && (a.kind === "photo" || a.kind === "illustration"));
  // Strips/device frames are wide (~1.6:1): tall screenshots get a clean region crop.
  const bandable = first && !first.hasFace && (first.kind === "screenshot" || first.kind === "product");
  const bands = bandable
    ? (await Promise.all([1.4, 2, 2.8].map((aspect) => regionDataUri(first.path, aspect)))).filter((b): b is { aspect: number; uri: string } => Boolean(b))
    : [];
  const trimmed = first && !first.hasFace && (first.kind === "screenshot" || first.kind === "product") ? await trimmedDataUri(first.path) : null;
  return {
    real: first ? { uri: trimmed ?? await dataUri(first.path), hasFace: first.hasFace, generated: false, fit: fitFor(first.kind), aspect: first.width && first.height ? first.width / first.height : undefined, bands: bands.length ? bands : undefined, kind: first.kind, place: await visualHint(first, trimmed !== null, load) } : null,
    scene: sceneAsset ? { uri: await dataUri(sceneAsset.path), hasFace: false, generated: false, fit: "cover", kind: sceneAsset.kind, place: await visualHint(sceneAsset, false, load) } : null,
  };
}

/** Drop flat-colour images and text-heavy photos (banners/og graphics) before choosing; screenshots stay (shown whole in frames). */
async function usableImageAssets(assets: BrandKit["assets"], load: (a: BrandKit["assets"][number]) => Promise<ImageMeta | null>): Promise<BrandKit["assets"]> {
  const candidates = assets.filter((a) => !isForeignSample(a) && (a.kind === "screenshot" || (a.kind !== "icon" && a.kind !== "other")));
  const metas = await Promise.all(candidates.map((a) => (a.kind === "screenshot" ? Promise.resolve(null) : load(a))));
  const out: BrandKit["assets"] = [];
  const texty = new Set<string>();
  for (let i = 0; i < candidates.length; i++) {
    const a = candidates[i]!;
    if (a.kind === "screenshot") { out.push(a); continue; }
    const m = metas[i];
    if (m?.texty) texty.add(a.key);
    if (!m || (m.flat && !m.alpha) || m.texty) continue;
    out.push(a);
  }
  // No real photo: the brand's own text-heavy graphics go in a device frame (screenshot layouts), not a generated scene.
  if (!out.some((a) => a.kind !== "screenshot")) {
    for (const g of deviceGraphics(assets, (a) => texty.has(a.key) || looksTexty(a, null))) out.push({ ...g, kind: "screenshot" });
  }
  return out;
}

function siteDomain(brand: BrandKit): string | null {
  for (const a of brand.assets) {
    try { return new URL(a.sourceUrl).hostname.replace(/^www\./, ""); } catch { /* next */ }
  }
  return null;
}

/**
 * Generated imagery for a spec that asks for it. Image provider fallback: a failed generation (5xx after its retries,
 * usage limit, moderation) must not cost the ad, so it returns no visual + the error and the ad is rendered with the
 * brand's real imagery or a text layout instead. Only an abort propagates.
 */
export async function generatedVisual(
  provider: StaticRenderInput["provider"],
  spec: AdSpec,
  palette: Palette,
  ratios: Ratio[],
  usage: UsageMeter[],
  signal?: AbortSignal,
): Promise<{ generated: Visual | null; imageError?: string }> {
  if (!spec.visual.generateImagery) return { generated: null };
  try {
    // A scene with readable text/UI/logo is regenerated once with the finding, then dropped (the ad falls back).
    let note = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const img = await provider.image({ prompt: buildImageryPrompt(spec, palette, note), size: imageSize(ratios), quality: "high", background: "opaque", signal });
      usage.push(img.usage);
      const check = await verifyScene(provider, img.png, usage, signal);
      if (check.ok) return { generated: { uri: `data:image/png;base64,${img.png.toString("base64")}`, hasFace: false, generated: true, fit: "cover" } };
      note = `The previous attempt was rejected for ${check.reasons.join("; ")}: this one must contain no writing of any kind.`;
      if (attempt === 1) return { generated: null, imageError: `scene rejected: ${check.reasons.join("; ")}` };
    }
    return { generated: null };
  } catch (e) {
    if (signal?.aborted) throw e;
    return { generated: null, imageError: e instanceof Error ? e.message : String(e) };
  }
}

export async function renderStaticAdWith(browser: Browser, input: StaticRenderInput): Promise<DetailedStaticRenderResult> {
  const { spec, brand, ratios, workDir, provider, signal } = input;
  const logoInfo = brand.logoPath ? await analyzeLogo(brand.logoPath) : null;
  const palette = applyOverrides(buildPalette(brand.colors, logoInfo?.vivid ?? null, logoWantsDark(logoInfo)), input.overrides);
  const fonts = buildFontPlan(brand.fonts);
  const usage: UsageMeter[] = [];
  const metaCache = new Map<string, ImageMeta | null>();
  const loadMeta = async (a: BrandKit["assets"][number]) => {
    if (!metaCache.has(a.key)) metaCache.set(a.key, await loadImageMeta(a));
    return metaCache.get(a.key) ?? null;
  };
  const { real, scene } = await pickVisuals(spec, brand, loadMeta);
  // plate_overlay: the text-free AI background named by spec.visual.assetKeys (registered in brand.plates by the plate pipeline).
  const plateAsset = spec.visual.assetKeys.map((k) => (brand.plates?.[k] ? brand.assets.find((a) => a.key === k) : undefined)).find((a) => a !== undefined);

  const { generated, imageError } = await generatedVisual(provider, spec, palette, ratios, usage, signal);

  const sceneVisual = scene ?? generated;
  const anyVisual = real ?? generated;
  // Unnamed layouts: alternate image-led templates in when the brand has real imagery.
  const imageIds = imageLayoutsFor(brand);
  let requested = requestedTemplate(spec);
  if (!matchTemplate(spec) && imageIds.length && spec.index % 2 === 0) {
    requested = (imageIds[Math.floor(spec.index / 2) % imageIds.length] ?? requested) as TemplateId;
  }
  const specQuote = quoteFrom(spec);
  const specStat = statFrom(spec);
  const specBullets = toBullets(spec.body);
  const specProbe = bodyProbe(spec.body);
  const caps = {
    hasNumber: specStat !== null,
    hasQuote: specQuote !== null,
    hasVisual: anyVisual !== null,
    hasSceneVisual: sceneVisual !== null,
    hasPlate: plateAsset !== undefined,
  };
  const pick = (id: TemplateId) => (isImageTemplateId(id) ? id : resolveTemplate(id, caps));
  const used = input.usedTemplates ?? [];
  // Split-photo layouts read as one composition: count the family together.
  const fam = (id: string) => (id === "photo_split" || id === "photo_before_after" ? "split" : id);
  // plate_overlay is exempt from the per-set cap: every plate ad uses it and the plate image itself provides the variety.
  const full = (id: TemplateId) => id !== PLATE_TEMPLATE_ID && used.filter((u) => fam(u) === fam(id)).length >= 2;
  // Least-used text template (ties rotate by ad index) so fallbacks spread instead of flooding one layout.
  const textFallback = (): TemplateId => {
    const alts = [...new Set(TEXT_ALTS.map((id) => resolveTemplate(id, caps)))];
    const count = (id: TemplateId) => used.filter((u) => u === id).length;
    const min = Math.min(...alts.map(count));
    const best = alts.filter((id) => count(id) === min);
    return best[Math.abs(spec.index) % Math.max(1, best.length)] ?? "minimal_type";
  };
  let template = pick(requested);
  if (full(template)) {
    // Set variety: rotate through image-led layouts, then text layouts, deterministically by ad index.
    const textAlts = TEXT_ALTS;
    const alts = [...imageIds, ...textAlts].map((id) => pick(id as TemplateId)).filter((id) => !full(id));
    template = alts[Math.abs(spec.index) % Math.max(1, alts.length)] ?? template;
  }
  const domain = siteDomain(brand);
  const visual = template === "problem_scene" || template === "notification" ? sceneVisual : anyVisual;
  const logoUri = logoInfo?.uri ?? (brand.logoPath ? await dataUri(brand.logoPath) : null);
  const computedFullFields = fullFields(input.usedFields ?? []);
  // A described photo the plan deliberately repeats (the only one showing this ad's product) is not swapped for another.
  const avoid = new Set((input.usedAssets ?? []).filter((k) => !(spec.visual.assetKeys.includes(k) && brand.assets.some((a) => a.key === k && a.shows))));
  const overrideFlags = ctxFlags(input.overrides);
  const usableAssets = isImageTemplateId(template) ? await usableImageAssets(brand.assets, loadMeta) : null;

  await mkdir(workDir, { recursive: true });
  const files: RenderedFile[] = [];
  const reports: RatioReport[] = [];
  let page: Page | null = null;
  let prevWidth = 0;
  let prevHeight = 0;
  try {
    for (const ratio of ratios) {
      signal?.throwIfAborted();
      const { width, height } = RATIO_PIXELS[ratio];
      let rid: TemplateId = template;
      let images: ImageMeta[] = [];
      if (isImageTemplateId(template) && usableAssets) {
        let choice = chooseImages(template, usableAssets, ratio, spec.visual.assetKeys, spec.index, avoid);
        // Downgrades (e.g. faces -> photo_split) can still saturate a template; try the other image layouts.
        for (const alt of imageIds) {
          if (!full(choice.template)) break;
          const c = chooseImages(alt as typeof template, usableAssets, ratio, spec.visual.assetKeys, spec.index, avoid);
          if (!full(c.template)) choice = c;
        }
        // No image layout fits (or all are saturated): spread across text templates when a set is tracked.
        if (full(choice.template) || (used.length && !isImageTemplateId(choice.template))) choice = { ...choice, template: textFallback(), assets: [] };
        images = (await Promise.all(choice.assets.map(loadMeta))).filter((m): m is ImageMeta => m !== null);
        rid = choice.template;
        if (isImageTemplateId(rid) && images.length < choice.assets.length) rid = images.length ? "photo_split" : "quote_thought";
        if (!isImageTemplateId(rid)) rid = resolveTemplate(rid, caps);
      }
      let plate: PlateRender | undefined;
      if (rid === PLATE_TEMPLATE_ID && plateAsset) {
        plate = await preparePlate({ path: plateAsset.path, width: plateAsset.width, height: plateAsset.height, plate: brand.plates?.[plateAsset.key] }, { width, height }, { palette, hasBody: Boolean(spec.body) });
      }
      const ctx: TemplateCtx = {
        id: rid, images, domain, variant: spec.index, fullFields: computedFullFields, ratio, palette, fonts, brandName: brand.brandName, logoUri, logoInfo,
        headline: spec.headline, hook: spec.hook, body: spec.body ?? null, cta: spec.cta ?? null,
        bullets: specBullets, quote: specQuote, stat: specStat, visual, ...(plate ? { plate } : {}),
        ...overrideFlags,
        ...(input.pinField ? { pinField: input.pinField } : {}),
      };
      if (!page) {
        page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
        // tsx/esbuild may inject __name() into serialised functions.
        await page.addInitScript("globalThis.__name = (f) => f;");
      } else if (prevWidth !== width || prevHeight !== height) {
        await page.setViewportSize({ width, height });
      }
      prevWidth = width;
      prevHeight = height;
      await page.setContent(renderTemplateHtml(ctx), { waitUntil: "load", timeout: 30_000 });
      await page.evaluate("globalThis.__name = globalThis.__name || ((f) => f);");
      const fit = await page.evaluate(inPageFit, fonts.families);
      if (!fit.ok) {
        reports.push({ ratio, template: rid, fit });
        throw new StaticRenderError("text_overflow", `Ad ${spec.index} (${rid}, ${ratio}) overflows at minimum font size: ${fit.overflow.join(", ")}`, { ratio, template: rid, overflow: fit.overflow });
      }
      // Photos are cropped (or framed) for the box they really got, after the text settled the layout.
      const placements = await placeImages(page);
      const contrast = (plate ? await ensurePlateContrast(page, width, height, plate.zone, plate.treatment.scrim.strength) : await ensureImageContrast(page, width, height)) ?? undefined;
      const pageText = specProbe ? String(await page.evaluate("document.body.innerText")) : "";
      const bodyShown = specProbe ? pageText.toLowerCase().replace(/[^a-z0-9]+/g, " ").includes(specProbe) : null;
      reports.push({ ratio, template: rid, fit, contrast, assetKeys: plate && plateAsset ? [plateAsset.key] : images.map((m) => m.key), field: fieldOf(ctx), bodyShown, ...(placements.length ? { placements } : {}) });
      if (contrast && !contrast.ok) {
        throw new StaticRenderError("low_contrast", `Ad ${spec.index} (${rid}, ${ratio}) text over image below AA even at full scrim: ${JSON.stringify(contrast.contrast)}`, { ratio, template: rid });
      }
      const base = join(workDir, `ad-${spec.index}-${ratio.replace(":", "x")}`);
      const clip = { x: 0, y: 0, width, height };
      const png = await page.screenshot({ type: "png", clip, animations: "disabled" });
      const jpg = await sharp(png).flatten({ background: "#ffffff" }).jpeg({ quality: 92 }).toBuffer();
      await Promise.all(([[png, "png", "image/png"], [jpg, "jpg", "image/jpeg"]] as const).map(async ([buf, ext, mime]) => {
        const path = `${base}.${ext}`;
        const bytes = buf.length;
        if (bytes >= MAX_FILE_BYTES) throw new StaticRenderError("file_too_large", `${path} is ${bytes} bytes`, { ratio, template: rid });
        await writeFile(path, buf);
        files.push({ ratio, path, mime, width, height, bytes });
      }));
    }
  } finally {
    await page?.close().catch(() => undefined);
  }
  return { files, usage, template, reports, palette: { ...palette, logoVivid: logoInfo?.vivid ?? null }, ...(imageError ? { imageError } : {}) };
}

export async function launchRenderBrowser(): Promise<Browser> {
  return chromium.launch({ args: ["--force-color-profile=srgb", "--font-render-hinting=none", "--disable-dev-shm-usage"] });
}

export const renderStaticAd: RenderStaticAd = async (input) => {
  const browser = await launchRenderBrowser();
  try {
    const { files, usage } = await renderStaticAdWith(browser, input);
    return { files, usage };
  } finally {
    await browser.close();
  }
};
