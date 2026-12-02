// Which of the owner's ads the showcase picker offers, as thumbnails. Pure: the page feeds it rows from one query.
import { parseBonus, thumbAssetFor } from "@/lib/ads/bonus-access";
import type { ShowcaseAd } from "./showcase-flow";

export interface ShowcaseAdRow {
  id: string;
  headline: string;
  createdAt: Date;
  visualBrief: unknown;
  assets: readonly { id: string; ratio: string; mime: string }[];
  run?: { brandProfile?: { name: string | null } | null } | null;
}

/**
 * Newest first, each ad once. Left out: locked bonus ads (they only have a blurred poster, so they can't be shown honestly)
 * and ads with no picture yet. The image is the owner's own preview route, so only they can see it here.
 */
export function showcaseAdsFrom(rows: readonly ShowcaseAdRow[]): { ads: ShowcaseAd[]; defaultTitle: string } {
  const seen = new Set<string>();
  const ads: ShowcaseAd[] = [];
  let defaultTitle = "";
  for (const row of [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())) {
    if (seen.has(row.id) || parseBonus(row.visualBrief)) continue;
    const asset = thumbAssetFor(row, false);
    if (!asset) continue;
    seen.add(row.id);
    ads.push({ id: row.id, headline: row.headline, thumbUrl: `/api/ads/assets/${asset.id}/preview` });
    defaultTitle ||= row.run?.brandProfile?.name?.trim() ?? "";
  }
  return { ads, defaultTitle };
}
