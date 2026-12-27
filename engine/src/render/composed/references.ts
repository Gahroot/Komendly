// Picks 2-4 real brand images to pass as gpt-image-2 references (logo first, no faces), as PNG data.
import sharp from "sharp";
import type { AdSpec } from "../../../../src/lib/ads/contracts";
import type { BrandKit } from "../static/types";
import { adText, photoMatch } from "../../jobs/photo-match";

export interface ComposedRef { label: string; mediaType: string; base64: string; screenshot?: boolean }

const RANK: Record<string, number> = { product: 0, screenshot: 1, photo: 2, illustration: 3, other: 4, icon: 5 };

/**
 * A business with no product photo and no screenshot sells a service (luggage delivery, cleaning). Its site photos are mostly
 * scenery, so they can't say what may appear in an ad: bringit.cool's clouds and wall clock got every suitcase rejected.
 */
export function isServiceBrand(brand: Pick<BrandKit, "assets">): boolean {
  return !brand.assets.some((a) => a.kind === "product" || a.kind === "screenshot");
}

export function pickAssets(spec: AdSpec, brand: BrandKit, max = 3): BrandKit["assets"] {
  const usable = brand.assets.filter((a) => !a.hasFace && a.kind !== "icon" && a.width >= 300);
  const wanted = new Set(spec.visual.assetKeys);
  // Service: only photos of what this ad is about (undescribed photos of older profiles stay).
  // The concept is left out: it was written around whatever photo the planner had, plane or clock included.
  const text = isServiceBrand(brand) ? adText({ ...spec, visual: { concept: "" } }) : null;
  return usable.filter((a) => text === null || !a.shows || photoMatch(a.shows, text) > 0)
    .sort((a, b) => Number(wanted.has(b.key)) - Number(wanted.has(a.key)) || (RANK[a.kind] ?? 9) - (RANK[b.kind] ?? 9) || b.width * b.height - a.width * a.height || a.key.localeCompare(b.key))
    .slice(0, max);
}

async function toPng(path: string): Promise<string> {
  return (await sharp(path, { density: 300 }).resize(1024, 1024, { fit: "inside", withoutEnlargement: true }).png().toBuffer()).toString("base64");
}

export async function buildReferences(spec: AdSpec, brand: BrandKit): Promise<ComposedRef[]> {
  // The logo is NOT passed: the model redrew it, duplicating the real overlay.
  const settled = await Promise.all(
    pickAssets(spec, brand).map(async (a): Promise<ComposedRef | null> => {
      try {
        return {
          label: a.kind === "screenshot" ? "real product screenshot" : `real ${a.kind} photo`,
          mediaType: "image/png",
          base64: await toPng(a.path),
          screenshot: a.kind === "screenshot",
        };
      } catch {
        return null;
      }
    }),
  );
  return settled.filter((r): r is ComposedRef => r !== null).slice(0, 4);
}
