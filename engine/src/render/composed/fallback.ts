// Runs the composed path; on any failure (QC reject, image limit, provider error) returns null files
// with meta explaining why, so the render job falls back to the template renderer.
import type { AdSpec, Ratio } from "../../../../src/lib/ads/contracts";
import type { AIProvider, UsageMeter } from "../../providers/types";
import type { BrandKit, RenderedFile } from "../static/types";
import { ComposedRejectedError, renderComposedAd } from "./index";
import { deviceGraphics, isForeignSample } from "../static/imagery";

interface Ctx { provider: AIProvider; usage: UsageMeter[]; signal?: AbortSignal }

export async function tryComposed(ctx: Ctx, i: { spec: AdSpec; brand: BrandKit; ratios: Ratio[]; workDir: string; avoidHashes?: string[]; sceneOffset?: number }): Promise<{ files: RenderedFile[] | null; meta: Record<string, unknown> }> {
  const started = Date.now();
  try {
    const once = () => renderComposedAd({ ...i, provider: ctx.provider, signal: ctx.signal });
    const r = await once().catch((e: unknown) => {
      if (!/fetch failed|ECONNRESET|socket hang up|ETIMEDOUT/i.test(String(e))) throw e;
      const u = (e as { usage?: UsageMeter[] }).usage;
      if (u) ctx.usage.push(...u);
      return once();
    });
    ctx.usage.push(...r.usage);
    return { files: r.files, meta: { path: "composed", attempts: r.attempts, hash: r.hash, sceneShift: r.sceneShift, logo: r.logo, ...(r.failedReasons.length ? { retriedFor: r.failedReasons.slice(0, 6) } : {}), ms: Date.now() - started } };
  } catch (e) {
    if (ctx.signal?.aborted) throw e;
    const u = (e as { usage?: UsageMeter[] }).usage;
    if (u) ctx.usage.push(...u);
    const reason = e instanceof ComposedRejectedError ? "qc_fail" : /image limit/i.test(String(e)) ? "image_limit" : "error";
    return { files: null, meta: { path: "template", fallbackFrom: "composed", reason, detail: (e instanceof Error ? e.message : String(e)).slice(0, 300), ms: Date.now() - started } };
  }
}

/** Template layouts that put a real photo/screenshot (or a generated scene) on the ad. */
const SHOWS_IMAGE = new Set(["photo_fullbleed", "photo_split", "product_spotlight", "photo_collage", "screenshot_device", "photo_caption", "photo_before_after", "hero_product", "problem_scene"]);
/** Order photo layouts are tried in for a fallback (the renderer downgrades a layout the assets can't carry). */
const PHOTO_ORDER = ["photo_caption", "photo_split", "photo_fullbleed", "product_spotlight", "screenshot_device"] as const;

interface FallbackAsset { key: string; kind: string; hasFace: boolean; width: number; height: number; sourceUrl?: string }

/**
 * Template fallback after the composed path failed (or was skipped): keep a real brand photo on the ad.
 * A text-only layout (quote_thought, minimal_type, offer_card...) or an image layout without an asset becomes the
 * least-used photo layout the brand's images support, with a real asset; a brand with no usable image gets a
 * generated scene (problem_scene). change=null: the spec already shows an image. Pure type is left to the
 * explicit typographic fallback ("type") only.
 */
export function photoFallbackSpec(
  spec: AdSpec,
  i: { assets: FallbackAsset[]; imageIds: readonly string[]; used?: readonly string[]; usedAssets?: readonly string[]; rejected?: readonly string[] },
): { spec: AdSpec; change: "photo" | "scene" | null } {
  const v = spec.visual;
  const usable = i.assets.filter((a) => !a.hasFace && a.kind !== "icon" && a.width >= 300 && a.height >= 200 && !(i.rejected ?? []).includes(a.key) && !isForeignSample({ sourceUrl: a.sourceUrl ?? "" }));
  // A brand whose only images are its own text-heavy graphics (komendly.com: og banners of its product) shows them in
  // a device frame rather than getting a generated scene.
  const graphics = new Set(deviceGraphics(usable.map((a) => ({ ...a, sourceUrl: a.sourceUrl ?? "", kind: a.kind as never, path: "" }))).map((a) => a.key));
  if (v.generateImagery || v.layout === "problem_scene") return { spec, change: null };
  const ownKeys = v.assetKeys.filter((k) => usable.some((a) => a.key === k));
  // A photo layout can't carry text-heavy graphics (the renderer would drop to type): those move to the device frame below.
  if (SHOWS_IMAGE.has(v.layout) && ownKeys.length && (!v.layout.startsWith("photo_") || ownKeys.some((k) => !graphics.has(k)))) return { spec, change: null };
  if (usable.length && i.imageIds.length) {
    const has = (kind: string) => usable.some((a) => a.kind === kind || (kind === "screenshot" && graphics.has(a.key)));
    const fits = PHOTO_ORDER.filter((l) => i.imageIds.includes(l) && (l !== "product_spotlight" || has("product")) && (l !== "screenshot_device" || has("screenshot")));
    const pool = fits.length ? fits : i.imageIds.filter((l) => l !== "photo_collage" && l !== "photo_before_after");
    const count = (l: string) => (i.used ?? []).filter((u) => u === l).length;
    const min = Math.min(...pool.map(count));
    const least = pool.filter((l) => count(l) === min);
    const layout = least[Math.abs(spec.index) % Math.max(1, least.length)] ?? "photo_split";
    const RANK: Record<string, number> = { photo: 0, product: 1, screenshot: 2, illustration: 3, other: 4 };
    const ranked = [...usable].sort((a, b) => (RANK[a.kind] ?? 9) - (RANK[b.kind] ?? 9) || b.width * b.height - a.width * a.height || a.key.localeCompare(b.key));
    const fit = layout === "screenshot_device" ? ranked.filter((a) => a.kind === "screenshot" || graphics.has(a.key)) : ranked;
    // A photo the pack's other ads already show is used again only when every fitting one is taken.
    const taken = new Set(i.usedAssets ?? []);
    const unused = fit.filter((a) => !taken.has(a.key));
    // Every fitting photo is already on another ad of the pack: a text ad on the brand's dark beats a repeated photo.
    if (taken.size && !unused.length && !ownKeys.length) return { spec, change: null };
    const pickFrom = unused.length ? unused : fit;
    const own = (layout === "screenshot_device" ? ownKeys.filter((k) => fit.some((a) => a.key === k)) : ownKeys).filter((k) => !unused.length || !taken.has(k));
    const key = own[0] ?? pickFrom[Math.abs(spec.index) % Math.max(1, pickFrom.length)]?.key;
    return { spec: { ...spec, visual: { ...v, layout, assetKeys: key ? [key] : [], generateImagery: false, imageryPrompt: undefined } }, change: "photo" };
  }
  // No real image any photo layout can carry: a generated scene of the offering (the renderer drops to a text
  // layout itself only if that generation fails).
  return { spec: { ...spec, visual: { ...v, layout: "problem_scene", assetKeys: [], generateImagery: true, imageryPrompt: v.imageryPrompt ?? v.concept } }, change: "scene" };
}
