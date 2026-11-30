// Is the Subscriber Success program the single owner of subscribers' non-transactional mail right now?
// True only when the flag is on AND it really sends (SUBSCRIBER_SUCCESS_DRY=0). Generic drips that overlap
// (expansion, Studio drop, free_ads_ways) skip paying subscribers then; while dry nothing changes.
import { SUBSCRIBER_SUCCESS_FLAG, successOwnsSubscriberMail } from "../../../src/lib/ads/subsuccess/contract";
import type { Db } from "../db";

export async function successOwnsMail(db: Pick<Db, "adsFeatureFlag">, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (!successOwnsSubscriberMail(true, env)) return false; // dry: nothing changes, no DB read
  try {
    const f = await db.adsFeatureFlag.findUnique({ where: { key: SUBSCRIBER_SUCCESS_FLAG } });
    return Boolean(f?.enabled);
  } catch {
    return false;
  }
}
