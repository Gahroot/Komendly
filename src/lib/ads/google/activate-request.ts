// Queue "start" or "pause" for one Google campaign Komendly created. Shared by the Google dialog's route and Ozzy's approved cards.
import type { GoogleAdsConnection, GooglePublish } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/ads/abuse";
import { enqueueJob } from "@/lib/ads/jobs";
import { AdsHttpError } from "@/lib/ads/workspace";
import { GOOGLE_JOBS } from "./config";
import { buildGoogleActivatePayload } from "./core/publish";

export async function enqueueGoogleActivate(
  row: GooglePublish, conn: GoogleAdsConnection, o: { action: "enable" | "pause"; userId: string },
): Promise<{ jobId: string; action: "enable" | "pause" }> {
  if (row.status !== "published" || !row.campaignResource) throw new AdsHttpError(409, "not_published", "This campaign isn't in Google Ads yet.");
  if (conn.customerId !== row.customerId) throw new AdsHttpError(409, "account_changed", "This campaign is in a different Google Ads account. Open Google Ads to change it.");
  const inFlight = await prisma.adJob.findFirst({
    where: { type: GOOGLE_JOBS.activate, workspaceId: row.workspaceId, status: { in: ["queued", "running"] }, payload: { path: ["publishId"], equals: row.id } },
    select: { id: true, payload: true },
  });
  if (inFlight) return { jobId: inFlight.id, action: (inFlight.payload as { action?: unknown }).action === "enable" ? "enable" : "pause" };
  if (!(await rateLimit(`google_activate:${row.workspaceId}`, 20, 3600))) throw new AdsHttpError(429, "rate_limited", "Too many changes. Please wait a while and try again.");
  const job = await enqueueJob({
    type: GOOGLE_JOBS.activate, runId: row.runId, workspaceId: row.workspaceId, priority: 5, maxAttempts: 2,
    payload: buildGoogleActivatePayload({ publishId: row.id, action: o.action, customerId: row.customerId, loginCustomerId: conn.loginCustomerId, mode: conn.mode, campaignResource: row.campaignResource, requestedBy: o.userId }),
  });
  return { jobId: job.id, action: o.action };
}
