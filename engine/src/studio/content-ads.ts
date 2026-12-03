// Ozzy Studio: real ads from the workspace's ad packs, as content for a video. A testimonial ad for the ad maker
// ("He put in his website. Got 10 ads in minutes.") needs the customer's REAL ad pack on screen, not mock cards.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Db } from "../db";
import type { Storage } from "../storage/s3";

export interface ContentAd { file: string; headline: string; ratio: string }

const RATIO_ORDER = ["4:5", "1:1", "9:16"];

/** Pure: one image per ad, JPEG over PNG, 4:5 then 1:1 then 9:16. */
export function pickAdImages(ads: Array<{ id: string; headline: string; assets: Array<{ ratio: string; storageKey: string; mime: string }> }>, max: number): Array<{ adId: string; headline: string; ratio: string; key: string; ext: string }> {
  const out: Array<{ adId: string; headline: string; ratio: string; key: string; ext: string }> = [];
  for (const a of ads) {
    const imgs = a.assets.filter((x) => /^image\/(jpeg|png|webp)$/.test(x.mime));
    imgs.sort((x, y) => (RATIO_ORDER.indexOf(x.ratio) + 9) % 9 - (RATIO_ORDER.indexOf(y.ratio) + 9) % 9 || (x.mime === "image/jpeg" ? -1 : 1) - (y.mime === "image/jpeg" ? -1 : 1));
    const best = imgs[0];
    if (!best) continue;
    out.push({ adId: a.id, headline: a.headline, ratio: best.ratio, key: best.storageKey, ext: best.mime === "image/png" ? "png" : best.mime === "image/webp" ? "webp" : "jpg" });
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Pure: the ads worth showing off first. Ads with a real photo or picture (composed, photo layouts) before text-only
 * ones (typographic fallbacks, quote/minimal/offer cards): a "look at his ads" moment of grey type cards reads as broken.
 */
export function rankShowcaseAds<T extends { visualBrief?: unknown }>(ads: T[]): T[] {
  const TEXT_ONLY = /^(minimal_type|quote_thought|offer_card|stat_card|ui_card|bold_statement|type_|before_after$)/;
  const score = (a: T) => {
    const vb = (a.visualBrief ?? {}) as { layout?: string; fallback?: string; assetKeys?: unknown[]; generateImagery?: boolean; render?: { path?: string; fallback?: string } };
    if (vb.render?.path === "composed") return 0;
    if (vb.fallback === "type" || vb.render?.fallback === "type") return 2;
    const pictured = (Array.isArray(vb.assetKeys) && vb.assetKeys.length > 0) || vb.generateImagery === true;
    return pictured && !TEXT_ONLY.test(vb.layout ?? "") ? 0 : TEXT_ONLY.test(vb.layout ?? "") ? 2 : 1;
  };
  return ads.map((a, i) => ({ a, i, s: score(a) })).sort((x, y) => x.s - y.s || x.i - y.i).map((x) => x.a);
}

/**
 * Pure: which named content sites (brand-pick chooseBrandProfile's `content`: a testimonial customer's website...) get their
 * real ads installed: the ones with a brand profile in this workspace, never the video's own brand, first mention first.
 */
export function contentAdSites(content: ReadonlyArray<{ host: string; profileId: string | null }>, brandProfileId: string | null, max = 2): Array<{ host: string; profileId: string }> {
  const out: Array<{ host: string; profileId: string }> = [];
  for (const c of content) {
    if (!c.profileId || c.profileId === brandProfileId || out.some((o) => o.profileId === c.profileId)) continue;
    out.push({ host: c.host, profileId: c.profileId });
    if (out.length >= max) break;
  }
  return out;
}

/** Install up to `max` ready static ads made for this brand profile into ./content/<host>/ad-N.<ext>. Never throws. */
export async function installContentAds(o: { db: Db; storage: Storage; project: string; workspaceId: string; profileId: string; host: string; max?: number; log?: (msg: string, data?: Record<string, unknown>) => void }): Promise<ContentAd[]> {
  try {
    const ads = await o.db.ad.findMany({
      where: { workspaceId: o.workspaceId, kind: "static", status: "ready", run: { brandProfileId: o.profileId } },
      orderBy: [{ createdAt: "desc" }, { index: "asc" }],
      take: 40,
      select: { id: true, headline: true, visualBrief: true, assets: { select: { ratio: true, storageKey: true, mime: true } } },
    });
    const picked = pickAdImages(rankShowcaseAds(ads), o.max ?? 8);
    if (!picked.length) return [];
    const dir = join(o.project, "content", o.host);
    await mkdir(dir, { recursive: true });
    const got = await Promise.all(picked.map(async (p, i) => {
      const file = `ad-${i + 1}.${p.ext}`;
      const b = await o.storage.get(p.key).catch(() => null);
      if (!b) return null;
      await writeFile(join(dir, file), b);
      return { file: `content/${o.host}/${file}`, headline: p.headline, ratio: p.ratio };
    }));
    return got.filter((x): x is ContentAd => x !== null);
  } catch (e) {
    o.log?.("studio content ads skipped", { host: o.host, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
    return [];
  }
}
