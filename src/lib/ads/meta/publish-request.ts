// Validates a publish request and enqueues the engine job + pending MetaPublish rows.
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { RATIOS, type Ratio } from "@/lib/ads/contracts";
import { enqueueJob } from "@/lib/ads/jobs";
import { AdsHttpError } from "@/lib/ads/workspace";
import { PUBLISH_GOALS, type PublishJobPayload } from "./core/publish";

export const PublishRequestSchema = z.object({
  runId: z.string().min(1),
  adIds: z.array(z.string().min(1)).min(1).max(50),
  adAccountId: z.string().regex(/^(act_)?\d+$/),
  pageId: z.string().regex(/^\d+$/),
  budget: z.number().int().positive().max(100_000_000).optional(), // minor units, ad set daily budget
  ratios: z.array(z.enum(RATIOS)).min(1).optional(),
  countries: z.array(z.string().regex(/^[A-Z]{2}$/)).max(25).optional(),
  goal: z.enum(PUBLISH_GOALS).optional(),
  /** The most to spend in a month, in the ad account's minor units (whole dollars). Recorded as the owner's limit; defaults to the daily budgets over a month. */
  monthlyLimit: z.number().int().positive().max(1_000_000_00).optional(),
});
export type PublishRequest = z.infer<typeof PublishRequestSchema>;

export function qcPassed(qcReport: unknown): boolean {
  return !!qcReport && typeof qcReport === "object" && (qcReport as { pass?: unknown }).pass === true;
}

/** Partner connections (Komendly's token) may only publish to the ad account + Page an admin picked. */
export function partnerSelectionMatches(conn: { adAccountId: string | null; pageId: string | null }, req: { adAccountId: string; pageId: string }): boolean {
  const strip = (id: string) => id.replace(/^act_/, "");
  return !!conn.adAccountId && !!conn.pageId && strip(conn.adAccountId) === strip(req.adAccountId) && conn.pageId === req.pageId;
}

/** Captain's sales launch adds its owner-approved numbers (total daily budget, pixel, the campaign it already created). */
export type PublishExtra = Pick<PublishJobPayload, "totalDailyBudgetMinor" | "pixelId" | "spendCapMinor" | "campaignId">;

export async function enqueueMetaPublish(req: PublishRequest, ctx: { workspaceId: string; userId: string }, extra: PublishExtra = {}) {
  const run = await prisma.adRun.findUnique({ where: { id: req.runId }, select: { workspaceId: true, ratios: true, status: true } });
  if (!run || run.workspaceId !== ctx.workspaceId) throw new AdsHttpError(404, "not_found", "Not found.");
  const ads = await prisma.ad.findMany({ where: { id: { in: req.adIds }, runId: req.runId, workspaceId: ctx.workspaceId }, include: { assets: true } });
  const eligible = ads.filter((a) => a.status === "ready" && qcPassed(a.qcReport));
  if (eligible.length !== req.adIds.length) throw new AdsHttpError(400, "ads_not_ready", "Only finished ads that passed quality checks can be published.");
  const ratios: Ratio[] = (req.ratios ?? RATIOS.filter((r) => run.ratios.includes(r))).filter((r) => run.ratios.includes(r));
  if (!ratios.length) throw new AdsHttpError(400, "no_ratios", "Pick at least one format.");
  const conn = await prisma.metaConnection.findUnique({ where: { workspaceId: ctx.workspaceId }, select: { viaPartner: true, adAccountId: true, pageId: true } });
  if (conn?.viaPartner && !partnerSelectionMatches(conn, req)) {
    throw new AdsHttpError(403, "partner_managed", "Komendly set up this Meta connection for one ad account and Page. Publish to those, or write to nolan@komendly.com.");
  }
  const payload: PublishJobPayload & { requestedBy: string } = {
    adIds: eligible.map((a) => a.id).sort(), adAccountId: req.adAccountId, pageId: req.pageId,
    budget: req.budget, ratios, countries: req.countries, goal: req.goal, requestedBy: ctx.userId, ...extra,
  };
  const job = await enqueueJob({ type: "publish_meta", runId: req.runId, workspaceId: ctx.workspaceId, payload: { ...payload }, priority: 5, maxAttempts: 1 });
  const rows = eligible.flatMap((a) => ratios.filter((r) => a.assets.some((x) => x.ratio === r)).map((ratio) => ({ adId: a.id, ratio, jobId: job.id, adAccountId: req.adAccountId })));
  await prisma.metaPublish.createMany({ data: rows });
  await prisma.metaConnection.update({ where: { workspaceId: ctx.workspaceId }, data: { adAccountId: req.adAccountId, pageId: req.pageId } }).catch(() => undefined);
  return { jobId: job.id, rows: rows.length };
}
