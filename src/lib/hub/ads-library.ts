// /dashboard/library for ads customers: the person's ads grouped by pack (a pack = one AdRun), newest first. Pure: the
// loader (load-ads-library.ts) hands it two query results, so there is never a lookup per card. Same lock rules as the
// pack page (run-view.ts): replaced ads hidden, locked bonus ads and trial ads past the free limit get a (blurred)
// picture but no Download. Thumbnails: the same preview URLs and thumbAssetFor as "My latest ads" (run-thumbs.ts).
import { isAdLocked, isReplacedAd, PREVIEW_RATIO, thumbAssetFor, trialLockedAdIds } from "@/lib/ads/bonus-access";
import { versionQuery } from "@/lib/ads/edit-view";
import { domainOf, isRunSettled, packStatusLabel, shortDate } from "@/lib/ads/home-model";
import type { RunStatus } from "@/lib/ads/run-types";

/** Newest packs shown (the page says so when it hits this). */
export const LIBRARY_PACKS = 12;

export interface LibraryRunRow {
  id: string;
  url: string;
  status: RunStatus;
  isTrial: boolean;
  createdAt: Date | string;
}

export interface LibraryAdRow {
  id: string;
  runId: string;
  index: number;
  kind: "static" | "motion";
  headline: string;
  status: string;
  visualBrief: unknown;
  qcReport: unknown;
  assets: readonly { id: string; ratio: string; mime: string }[];
}

export interface LibraryAd {
  id: string;
  headline: string;
  /** Preview URL (blurred by the server for locked ads); null while there is no file yet. */
  thumbUrl: string | null;
  /** Null when this ad can't be downloaded (locked, or no file yet). */
  downloadUrl: string | null;
  locked: boolean;
  motion: boolean;
}

export interface LibraryPack {
  id: string;
  /** "sweetgreen.com": the heading. */
  domain: string;
  /** "Nov 30": the date next to it. */
  dateLabel: string;
  /** Plain status ("Making your ads") only when the pack is not simply ready. */
  statusLabel: string | null;
  building: boolean;
  /** Ready ads, in order. */
  ads: LibraryAd[];
  /** "10 ads". */
  countLabel: string;
  /** The pack page. */
  href: string;
  /** The whole-pack ZIP; null when nothing in it can be downloaded. */
  zipUrl: string | null;
}

const ratioOk = (a: { ratio: string }) => a.ratio !== PREVIEW_RATIO && a.ratio !== "poster";

/** The file "Download" gives: a still ad's best picture, a motion ad's video. Null when locked or there is none. */
function downloadAsset(ad: LibraryAdRow, locked: boolean): { id: string; ratio: string; mime: string } | null {
  if (locked) return null;
  if (ad.kind === "motion") return ad.assets.find((a) => a.mime.startsWith("video/") && ratioOk(a)) ?? null;
  return thumbAssetFor(ad, true);
}

export function buildAdsLibrary(i: { runs: readonly LibraryRunRow[]; ads: readonly LibraryAdRow[]; unlocked: boolean; freeTrialAds: number }): LibraryPack[] {
  const byRun = new Map<string, LibraryAdRow[]>();
  for (const ad of i.ads) byRun.set(ad.runId, [...(byRun.get(ad.runId) ?? []), ad]);
  const packs: LibraryPack[] = [];
  for (const run of i.runs) {
    const live = (byRun.get(run.id) ?? []).filter((a) => !isReplacedAd(a.qcReport)).sort((a, b) => a.index - b.index);
    const packLocked = trialLockedAdIds(run, live, i.unlocked, i.freeTrialAds);
    const ads: LibraryAd[] = live
      .filter((a) => a.status === "ready")
      .map((a) => {
        const locked = isAdLocked(a.visualBrief, i.unlocked) || packLocked.has(a.id);
        const thumb = thumbAssetFor(a, i.unlocked);
        const file = downloadAsset(a, locked);
        return {
          id: a.id,
          headline: a.headline,
          thumbUrl: thumb ? `/api/ads/assets/${thumb.id}/preview${locked ? "" : versionQuery(a.visualBrief)}` : null,
          downloadUrl: file ? `/api/ads/assets/${file.id}/download` : null,
          locked,
          motion: a.kind === "motion",
        };
      });
    const building = !isRunSettled(run.status);
    if (ads.length === 0 && !building) continue; // a failed or empty pack has nothing to show here
    const createdAt = typeof run.createdAt === "string" ? run.createdAt : run.createdAt.toISOString();
    packs.push({
      id: run.id,
      domain: domainOf(run.url),
      dateLabel: shortDate(createdAt, "en-US"),
      statusLabel: packStatusLabel(run.status),
      building,
      ads,
      countLabel: `${ads.length} ${ads.length === 1 ? "ad" : "ads"}`,
      href: `/ads/runs/${run.id}`,
      zipUrl: ads.some((a) => a.downloadUrl) ? `/api/ads/runs/${run.id}/download` : null,
    });
  }
  return packs;
}
