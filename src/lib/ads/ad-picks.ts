// "Ozzy's pick" on the pack page: the same ranking the ads_ready email uses for "my favourite" (rankAdsForEmail), so the
// page and the email point at the same ads. Server side (run-view.ts) computes it; the page only reads `AdView.pick`.
import { rankAdsForEmail } from "./lifecycle/select";

export interface PickCandidate {
  id: string;
  index: number;
  kind: string;
  status: string;
  qcReport: unknown;
  qcAttempts: number;
  /** Trial bonus ad (story, video, fresh): never picked. */
  bonus: boolean;
  /** Not open to the customer yet (past the free pack limit). */
  locked: boolean;
  /** Files on the ad (a pack whose files expired has none). */
  assetCount: number;
}

/** Picks per pack. */
export const MAX_PICKS = 3;

/**
 * Top 3 ready, open still ads by the email's ranking. A pack with 3 or fewer such ads gets 1 pick (one favourite, as the
 * email says): marking every ad would say nothing. Fewer than 2 ads: no picks.
 */
export function pickAdIds(ads: readonly PickCandidate[]): Set<string> {
  const open = ads.filter((a) => a.status === "ready" && !a.bonus && !a.locked);
  const ranked = rankAdsForEmail(open.map((a) => ({ ...a, hasImage: a.assetCount > 0 })));
  const n = ranked.length > MAX_PICKS ? MAX_PICKS : ranked.length > 1 ? 1 : 0;
  return new Set(ranked.slice(0, n).map((a) => a.id));
}
