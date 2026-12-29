// QC refill (founder 30 Nov 2026: paying customers' packs are always full; subscription compute is a fixed cost):
// every ad of a paying workspace that ended failed_qc / failed is re-rendered with a fresh QC budget, deterministic (no
// LLM), at most MAX_AGENT_REQUEUES_PER_AD times per ad by the agent. Workspaces with a live subscription are SKIPPED:
// the subscriber-success loop (engine/src/subsuccess) owns their remakes, so the two never both re-queue an ad (the
// status-guarded update below is the backstop). This covers the other paying customers (e.g. $9 unlock buyers). Gift/nurture runs never; replaced ads and bonus
// stories whose source has no files are skipped. Dry mode records what it would requeue.
import type { Prisma } from "@prisma/client";
import { OPS_ACTION_EVENT } from "../../../src/lib/ops/agent/contract";
import { qcFailures } from "../../../src/lib/ops/agent/freshness";
import { MAX_AGENT_REQUEUES_PER_AD } from "../../../src/lib/ops/agent/policy";
import type { Db } from "../db";
import { paidWorkspaceIds } from "../jobs/paid";
import { isFreeRun } from "../jobs/gift-policy";
import { requeueAd } from "../jobs/delivery-watch";
import { currentBuild } from "./build";

export const REFILL_WINDOW_DAYS = 14;
export const REFILL_MAX_PER_TICK = 10;
/** Subscription statuses owned by subscriber success. */
export const SUBSCRIBER_STATUSES = ["active", "trialing", "past_due"] as const;
const o = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

export async function qcRefill(db: Db, dry: boolean, now: Date): Promise<{ requeued: number; skipped: number }> {
  const paidAll = await paidWorkspaceIds(db);
  const subscribers = paidAll.length ? await db.adsWorkspace.findMany({ where: { id: { in: paidAll }, subscriptionStatus: { in: [...SUBSCRIBER_STATUSES] } }, select: { id: true } }) : [];
  const subs = new Set(subscribers.map((w) => w.id));
  const paid = paidAll.filter((id) => !subs.has(id));
  if (!paid.length) return { requeued: 0, skipped: 0 };
  const ads = await db.ad.findMany({
    where: { workspaceId: { in: paid }, status: { in: ["failed_qc", "failed"] }, updatedAt: { gte: new Date(now.getTime() - REFILL_WINDOW_DAYS * 86_400_000) } },
    select: { id: true, kind: true, runId: true, workspaceId: true, status: true, qcReport: true, visualBrief: true, run: { select: { kind: true, userId: true } } },
    orderBy: { updatedAt: "asc" }, take: 100,
  });
  if (!ads.length) return { requeued: 0, skipped: 0 };
  const adIds = ads.map((a) => a.id);
  const srcIds = [...new Set(ads.map((a) => o(a.visualBrief).bonusOf).filter((x): x is string => typeof x === "string"))];
  const [srcAssets, busyJobs, doneEvents] = await Promise.all([
    srcIds.length ? db.adAsset.findMany({ where: { adId: { in: srcIds } }, distinct: ["adId"], select: { adId: true } }) : Promise.resolve([]),
    db.adJob.findMany({ where: { adId: { in: adIds }, status: { in: ["queued", "running"] } }, distinct: ["adId"], select: { adId: true } }),
    db.adsEvent.findMany({
      where: {
        name: OPS_ACTION_EVENT,
        workspaceId: { in: paid },
        AND: [{ props: { path: ["tool"], equals: "requeue_ad" } }, { props: { path: ["ok"], equals: true } }, { props: { path: ["dry"], equals: dry } }],
      },
      select: { props: true },
    }),
  ]);
  const hasSrcAsset = new Set(srcAssets.map((a) => a.adId));
  const busyAdIds = new Set(busyJobs.map((j) => j.adId).filter((id): id is string => Boolean(id)));
  const doneCounts = new Map<string, number>();
  for (const e of doneEvents) {
    const adId = o(o(e.props).args).adId;
    if (typeof adId === "string") doneCounts.set(adId, (doneCounts.get(adId) ?? 0) + 1);
  }
  let requeued = 0, skipped = 0;
  for (const ad of ads) {
    if (requeued >= REFILL_MAX_PER_TICK) break;
    if (isFreeRun(ad.run) || o(ad.qcReport).replacedBy) { skipped++; continue; }
    const src = o(ad.visualBrief).bonusOf;
    if (typeof src === "string" && !hasSrcAsset.has(src)) { skipped++; continue; }
    if (busyAdIds.has(ad.id)) { skipped++; continue; }
    const done = doneCounts.get(ad.id) ?? 0;
    if (done >= MAX_AGENT_REQUEUES_PER_AD) { skipped++; continue; }
    const why = ad.status === "failed_qc" ? `failed QC: ${qcFailures(ad.qcReport).join("; ").slice(0, 300) || "?"}` : "render failed";
    let ok = true;
    if (!dry) {
      // Shared, status-guarded requeue (also used by subscriber success): only one of the two can move the ad.
      ok = await requeueAd(db, { id: ad.id, kind: ad.kind, runId: ad.runId, workspaceId: ad.workspaceId, visualBrief: ad.visualBrief }, [ad.status as "failed" | "failed_qc"], "ops-agent qc refill");
    }
    await db.adsEvent.create({ data: { name: OPS_ACTION_EVENT, workspaceId: ad.workspaceId, userId: ad.run.userId, props: { key: `qc:${ad.id}`, build: currentBuild(), tool: "requeue_ad", args: { adId: ad.id, runId: ad.runId, reason: why }, ok, dry, blocked: null, result: dry ? `DRY: would re-render ${ad.kind} ad with a fresh QC budget (${why})` : ok ? "re-render queued with a fresh QC budget" : "ad changed meanwhile" } as unknown as Prisma.InputJsonValue } });
    if (ok) requeued++;
  }
  return { requeued, skipped };
}
