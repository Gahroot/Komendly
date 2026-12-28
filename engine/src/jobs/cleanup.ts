// cleanup job: reap orphaned jobs/stuck runs, then delete expired run objects
// (AdAsset.expiresAt < now). Never brand keys.
import { isBrandKey } from "../storage/keys";
import { reapOrphans, reaperOptionsFromEnv } from "../queue/reaper";
import type { JobContext } from "./context";
import { purgeLeadsJob } from "./lead-retention";
import { keptAdWhere, ledgerPaidWorkspaceIds, planWorkspaceIds } from "./paid";
import { bonusKindOf } from "./trial-fill";
import { deliveryWatch, requeueAd } from "./delivery-watch";

export async function cleanupJob(ctx: JobContext): Promise<unknown> {
  const { db, storage } = ctx;
  const reaped = await reapOrphans(db, reaperOptionsFromEnv(process.env, ctx.now()));
  let deleted = 0;
  // Paying customers keep their ads: a workspace that ever bought credits or a plan is never swept
  // (a 28 Nov $9 buyer unlocked a 13-day-old pack whose files this job had already deleted).
  // Workspaces on a live plan count too, however the plan was granted (internal accounts have only admin_adjust rows):
  // their packs, weekly drops and Studio ads are never swept (their free gift/nurture runs keep the TTL).
  // A client workspace has no ledger or plan of its own: its home's payment keeps its files.
  const [ledgerRoots, planRoots] = await Promise.all([ledgerPaidWorkspaceIds(db), planWorkspaceIds(db, ctx.now())]);
  const roots = [...new Set([...ledgerRoots, ...planRoots])];
  const children = roots.length
    ? await db.adsWorkspace.findMany({ where: { parentWorkspaceId: { in: roots } }, select: { id: true, parentWorkspaceId: true } })
    : [];
  const childrenOf = new Map<string, string[]>();
  for (const c of children) {
    if (!c.parentWorkspaceId) continue;
    const list = childrenOf.get(c.parentWorkspaceId);
    if (list) list.push(c.id);
    else childrenOf.set(c.parentWorkspaceId, [c.id]);
  }
  const expand = (ids: string[]) => {
    const out = new Set(ids);
    for (const id of ids) for (const cid of childrenOf.get(id) ?? []) out.add(cid);
    return [...out];
  };
  const ledgerPaid = expand(ledgerRoots);
  const planPaid = expand(planRoots);
  const kept = keptAdWhere(ledgerPaid, planPaid);
  const paid = [...new Set([...ledgerPaid, ...planPaid])];
  if (kept) await db.adAsset.updateMany({ where: { expiresAt: { not: null }, ad: kept }, data: { expiresAt: null } });
  const skippedIds = new Set<string>();
  for (let round = 0; round < 20; round++) {
    const baseWhere = expiredUnpaidWhere(ctx.now(), ledgerPaid, planPaid);
    const where = skippedIds.size ? { ...baseWhere, id: { notIn: [...skippedIds] } } : baseWhere;
    const rows = await db.adAsset.findMany({ where, orderBy: { id: "asc" }, select: { id: true, storageKey: true }, take: 500 });
    if (rows.length === 0) break;
    const keys = rows.map((r) => r.storageKey).filter((k) => !isBrandKey(k));
    const failedKeys = new Set<string>();
    if (keys.length) {
      if (typeof storage.deleteRunObjectsDetailed === "function") {
        const res = await storage.deleteRunObjectsDetailed(keys);
        for (const k of res.failedKeys) failedKeys.add(k);
      } else {
        await storage.deleteRunObjects(keys);
      }
    }
    const deletableIds: string[] = [];
    const brandIds: string[] = [];
    for (const r of rows) {
      if (isBrandKey(r.storageKey)) brandIds.push(r.id);
      else if (failedKeys.has(r.storageKey)) skippedIds.add(r.id);
      else deletableIds.push(r.id);
    }
    if (deletableIds.length) await db.adAsset.deleteMany({ where: { id: { in: deletableIds } } });
    // Brand-key rows are never deleted: just clear their TTL.
    if (brandIds.length) await db.adAsset.updateMany({ where: { id: { in: brandIds } }, data: { expiresAt: null } });
    deleted += deletableIds.length;
    if (deletableIds.length === 0 && brandIds.length === 0) break;
  }
  // Delivery guarantee watchdog: restores swept paid packs (was restorePaidAssets), re-queues lost renders, flags
  // stuck/dead work and undelivered purchases, emails the owner (delivery-watch.ts).
  const delivery = await deliveryWatch({ db, storage, now: ctx.now() }, paid).catch((e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }));
  const restored = "byKind" in delivery ? (delivery.healedByKind.no_assets ?? 0) : 0;
  // Meta leads: 180-day retention (prd.md R6).
  const leads = await purgeLeadsJob(ctx).catch(() => null);
  return { deleted, restored, ...reaped, leads, delivery };
}

/** Workspaces that have paid at least once (a top-up such as the $9 unlock, or a plan grant). */
export { paidWorkspaceIds } from "./paid";

/** Expired assets, never those of a paying workspace (or a plan workspace's paid work, see keptAdWhere). */
export function expiredUnpaidWhere(now: Date, ledgerPaid: string[], planPaid: string[] = []) {
  const kept = keptAdWhere(ledgerPaid, planPaid);
  return { expiresAt: { lt: now }, ...(kept ? { NOT: { ad: kept } } : {}) };
}

/**
 * A paying workspace's ready ads whose files were already swept (e.g. someone paid $9 to unlock a pack
 * older than the asset TTL) are re-rendered from their saved copy and design. Bonus stories wait until
 * the ad they are framed from has its image back. Each ad is re-queued once (it leaves "ready").
 */
export async function restorePaidAssets(ctx: JobContext, paid: string[], limit = 40): Promise<number> {
  if (!paid.length) return 0;
  const { db } = ctx;
  const ads = await db.ad.findMany({
    where: { workspaceId: { in: paid }, status: "ready", assets: { none: {} } },
    select: { id: true, kind: true, runId: true, workspaceId: true, visualBrief: true, run: { select: { isTrial: true } } },
    take: limit,
  });
  let n = 0;
  for (const ad of ads) {
    if (bonusKindOf(ad.visualBrief) === "story") {
      const src = (ad.visualBrief as { bonusOf?: unknown } | null)?.bonusOf;
      if (typeof src !== "string" || (await db.adAsset.count({ where: { adId: src } })) === 0) continue;
    }
    if (await requeueAd(db, ad, ["ready"], "assets_expired_restore")) n++; // fresh QC budget: it passed QC once
  }
  return n;
}
