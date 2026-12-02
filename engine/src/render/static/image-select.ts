// Choose real site assets for an image-led template (per ratio) and fall back gracefully.
import type { Ratio } from "../../../../src/lib/ads/contracts";
import { RATIO_PIXELS } from "../../../../src/lib/ads/contracts";
import { MAX_UPSCALE, MIN_KEEP, PHOTO_KINDS, coverKeep, coverScale, findBeforeAfter, fullBleedSafe, isLowRes, type BrandAsset } from "./imagery";
import { splitPhotoBox, type ImageTemplateId, type TemplateId } from "./layout";

export interface ImageChoice {
  template: TemplateId;
  assets: BrandAsset[];
}

const MIN_EDGE = 400;
const big = (a: BrandAsset) => Math.max(a.width, a.height) >= MIN_EDGE;
const area = (a: BrandAsset) => a.width * a.height;

/** Box an asset would fill (per template); null = no shape preference. */
type BoxFor = ((a: BrandAsset) => { width: number; height: number }) | null;

/** How badly an asset fits its box: shape mismatch (ln of the aspect ratio) + a big penalty when it must be stretched past MAX_UPSCALE. */
export function fitCost(a: BrandAsset, box: { width: number; height: number }): number {
  const shape = Math.abs(Math.log(a.width / a.height / (box.width / box.height)));
  return shape + (coverScale(a, box.width, box.height) > MAX_UPSCALE + 1e-9 ? 2 : 0);
}

/** A comfortable fit: cover keeps >= 2/3 of the image and needs no more than MAX_UPSCALE. */
const fitsWell = (a: BrandAsset, box: { width: number; height: number }) => coverKeep(a, box.width, box.height) >= 2 / 3 - 1e-9 && coverScale(a, box.width, box.height) <= MAX_UPSCALE + 1e-9;

/**
 * Stable order: preferred keys (best fitting first), then assets that fit the box well (non-face, kind rank, resolution;
 * rotated by ad index for variety), then the rest by fit. Without a box: the old order (non-face, kind, resolution).
 */
function rank(list: BrandAsset[], preferred: string[], index: number, kinds: ReadonlyArray<BrandAsset["kind"]>, boxFor: BoxFor = null): BrandAsset[] {
  const cost = (a: BrandAsset) => (boxFor ? fitCost(a, boxFor(a)) : 0);
  const pref = list.filter((a) => preferred.includes(a.key)).sort((x, y) => cost(x) - cost(y) || preferred.indexOf(x.key) - preferred.indexOf(y.key));
  const rest = list
    .filter((a) => !preferred.includes(a.key))
    .sort((x, y) => Number(x.hasFace) - Number(y.hasFace) || kinds.indexOf(x.kind) - kinds.indexOf(y.kind) || area(y) - area(x) || (x.key < y.key ? -1 : 1));
  const good = boxFor ? rest.filter((a) => fitsWell(a, boxFor(a))) : rest;
  const poor = boxFor ? rest.filter((a) => !fitsWell(a, boxFor(a))).sort((x, y) => cost(x) - cost(y)) : [];
  const top = good.slice(0, 8);
  const k = top.length ? Math.abs(index) % top.length : 0;
  return [...pref, ...top.slice(k), ...top.slice(0, k), ...good.slice(8), ...poor];
}

/**
 * Real assets for `id` at `ratio`, or the next template that the assets support:
 * fullbleed/caption -> split (low-res or face without box) ; collage(1 image) -> fullbleed ;
 * spotlight/device -> split ; split -> hero_product (screenshots) -> quote_thought ;
 * photo_before_after -> before_after (text).
 */
export function chooseImages(id: ImageTemplateId, assets: BrandAsset[], ratio: Ratio, preferred: string[], index: number, avoid: ReadonlySet<string> = new Set()): ImageChoice {
  const { width: W, height: H } = RATIO_PIXELS[ratio];
  const photos = assets.filter((a) => PHOTO_KINDS.includes(a.kind) && big(a));
  // Photos other ads of the pack already show (`avoid`) go last, and a layout whose only fitting photo is taken gives
  // way to the next layout while an unused photo remains (no repeated photo within a pack).
  const unused = (a: BrandAsset) => !avoid.has(a.key) && !a.hasFace;
  const spare = photos.some(unused);
  const fresh = (list: BrandAsset[]) => (avoid.size ? [...list.filter(unused), ...list.filter((a) => !unused(a))] : list);
  const taken = (a: BrandAsset | undefined) => !!a && avoid.has(a.key) && spare;
  const kinds = ["photo", "illustration", "product"] as const;
  const frame = () => ({ width: W, height: H });
  const split = (a: BrandAsset) => splitPhotoBox(a, ratio);
  switch (id) {
    case "photo_fullbleed":
    case "photo_caption": {
      // Full-bleed only when the frame keeps at least half the photo each way (no "zoomed into a corner") at a sharp scale.
      const ok = fresh(rank(photos.filter((a) => fullBleedSafe(a) && !isLowRes(a, W, H) && coverKeep(a, W, H) >= MIN_KEEP - 1e-9), preferred, index, kinds, frame));
      // The planner's photo (matched to the copy) that can't fill the frame goes in a split box rather than swapped for another photo.
      const mine = photos.find((a) => preferred.includes(a.key) && !a.hasFace && !taken(a));
      if (mine && !ok.some((a) => a.key === mine.key)) return chooseImages("photo_split", assets, ratio, preferred, index, avoid);
      return ok[0] && !taken(ok[0]) ? { template: id, assets: [ok[0]] } : chooseImages("photo_split", assets, ratio, preferred, index, avoid);
    }
    case "photo_collage": {
      // In a pack (avoid given) a collage is built only from photos no other ad shows: it would otherwise repeat them all.
      const ok = rank(photos.filter((a) => fullBleedSafe(a) && (!avoid.size || (unused(a) && a.kind !== "illustration"))), preferred, index, kinds, () => ({ width: W / 2, height: H / 3 }));
      if (ok.length >= 2) return { template: id, assets: ok.slice(0, 4) };
      return chooseImages("photo_fullbleed", assets, ratio, preferred, index, avoid);
    }
    case "product_spotlight": {
      const prod = rank(assets.filter((a) => a.kind === "product" && big(a)), preferred, index, ["product"]);
      if (prod[0]) return { template: id, assets: [prod[0]] };
      return chooseImages("photo_split", assets, ratio, preferred, index, avoid);
    }
    case "screenshot_device": {
      const shots = assets.filter((a) => a.kind === "screenshot" && a.width >= 600);
      const tallFirst = ratio === "9:16" ? [...shots].sort((x, y) => Number(y.height >= y.width * 1.4) - Number(x.height >= x.width * 1.4)) : shots.filter((a) => a.width >= a.height);
      const pick = rank(tallFirst.length ? tallFirst : shots, preferred, 0, ["screenshot"]);
      if (ratio === "9:16") pick.sort((x, y) => Number(y.height >= y.width * 1.4) - Number(x.height >= x.width * 1.4));
      return pick[0] ? { template: id, assets: [pick[0]] } : chooseImages("photo_split", assets, ratio, preferred, index, avoid);
    }
    case "photo_before_after": {
      const pair = findBeforeAfter(photos);
      return pair ? { template: id, assets: pair } : { template: "before_after", assets: [] };
    }
    case "photo_split":
    default: {
      const ok = fresh(rank(photos, preferred, index, kinds, split));
      if (ok[0]) return { template: "photo_split", assets: [ok[0]] };
      const shot = assets.find((a) => a.kind === "screenshot" && a.width >= 600);
      return { template: shot ? "hero_product" : "quote_thought", assets: [] };
    }
  }
}
