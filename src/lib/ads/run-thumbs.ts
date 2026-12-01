// Home "My latest ads": up to three real thumbnails per pack, from ads the owner already sees (never a locked bonus ad).
// Pure: the /api/ads/runs route feeds it one query's rows, so no per-pack lookups.
import { parseBonus, thumbAssetFor } from "./bonus-access";

/** Thumbnails shown per pack. */
export const RUN_THUMBS_PER_RUN = 3;
/** Only the newest packs get thumbnails (the home shows the latest few); keeps the one extra query small. */
export const RUN_THUMBS_RUNS = 8;

export interface ThumbAd {
  runId: string;
  index: number;
  visualBrief: unknown;
  assets: readonly { id: string; ratio: string; mime: string }[];
}

/** The pack's first ready ads (by position) as stable preview URLs. Bonus ads are skipped: a free pack's locked ones only have a blurred poster. */
export function pickRunThumbs(ads: readonly ThumbAd[], perRun: number = RUN_THUMBS_PER_RUN): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const ad of [...ads].sort((a, b) => a.index - b.index)) {
    const urls = out.get(ad.runId) ?? [];
    if (urls.length >= perRun || parseBonus(ad.visualBrief)) continue;
    const asset = thumbAssetFor(ad, false);
    if (!asset) continue;
    urls.push(`/api/ads/assets/${asset.id}/preview`);
    out.set(ad.runId, urls);
  }
  return out;
}
