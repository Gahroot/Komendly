// Owner growth service: the unified report, Prisma/Next side. One builder (report.ts) for the weekly report and the
// renewal-period report. Delivery rules (no double emails):
//  - weekly: replaces the old owner-growth digest (same opt-in `digestOptIn`, same flag sys_growth_digest, same claim) and, for
//    workspaces that get it, the Meta results paragraphs in the Monday ad email (engine weeklyResultsParagraphs returns [] then).
//  - renewal: queued by the Stripe invoice webhook (GrowthReport kind "renewal", periodKey invoice:<id>, unique = idempotent),
//    sent by the hourly cron when flag sys_renewal_report is on; a weekly report is skipped within 4 days after a renewal one.
// GrowthReport is the claim: created before sending, unique per (workspace, kind, periodKey).
import type { AdsWorkspace } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { appBaseUrl, sendAdsMail } from "@/lib/ads/mailer";
import { isoWeekKey } from "@/lib/ads/weekly-drop";
import { FOLLOW_UP_WORKFLOW, INQUIRY_WORKFLOW, RENEWAL_REPORT_FLAG, parseBrief } from "./contracts";
import { computeHeartbeat, type HeartbeatDb } from "./heartbeat-server";
import { businessName, isUniqueViolation } from "./pipeline";
import { buildUnifiedReport, renderUnifiedReport, type PlatformNumbers, type UnifiedReport, type WorkSplit } from "./report";
import { loadResultsBlock } from "./results-server";

const db = prisma;
const DAY = 86_400_000;
const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)]! : null; };
export const WEEKLY_AFTER_RENEWAL_MS = 4 * DAY;
export const RENEWAL_STALE_MS = 7 * DAY;

async function platformNumbers(workspaceId: string, from: number, to: number, currency: string): Promise<PlatformNumbers | null> {
  const r = await db.adPerformanceDay.aggregate({ where: { workspaceId, day: { gte: new Date(from).toISOString().slice(0, 10), lt: new Date(to).toISOString().slice(0, 10) } }, _sum: { spendMinor: true, leads: true }, _count: { _all: true } });
  const days = r._count?._all ?? 0;
  return days ? { spendMinor: r._sum?.spendMinor ?? 0, leads: r._sum?.leads ?? 0, days, currency } : null;
}

async function workSplit(workspaceId: string, from: number, to: number): Promise<WorkSplit> {
  const win = { gte: new Date(from), lt: new Date(to) };
  const [firsts, followUps, metaPub, googlePub, merged] = await Promise.all([
    db.growthActionAttempt.findMany({ where: { workspaceId, workflow: INQUIRY_WORKFLOW, mode: "live", state: { in: ["sent", "confirmed"] }, sentAt: win }, select: { sentAt: true, opportunity: { select: { receivedAt: true, mode: true, mergedIntoId: true } } }, take: 2000 }),
    db.growthActionAttempt.count({ where: { workspaceId, workflow: FOLLOW_UP_WORKFLOW, mode: "live", state: { in: ["sent", "confirmed"] }, sentAt: win } }),
    db.metaPublish.count({ where: { status: "published", ad: { workspaceId }, createdAt: win } }),
    db.googlePublish.count({ where: { workspaceId, status: "published", createdAt: win } }),
    db.growthOpportunity.count({ where: { workspaceId, mode: "live", mergedAt: win } }),
  ]);
  const real = firsts.filter((a) => a.opportunity && a.opportunity.mode === "live" && !a.opportunity.mergedIntoId && a.sentAt);
  return { replied: real.length, followUps, handedOff: 0, publishes: metaPub + googlePub, merged, medianFirstResponseMin: median(real.map((a) => (a.sentAt!.getTime() - a.opportunity!.receivedAt.getTime()) / 60_000)) };
}

export interface BuiltReport { report: UnifiedReport; mail: { subject: string; text: string; html: string } }

/** Build one report for the `days` ending at `now`, compared with the same-length period before it. */
export async function buildReportFor(ws: AdsWorkspace, o: { kind: "weekly" | "renewal"; now: number; days: number; url: string; paused: boolean; hasStandingPolicy: boolean; businessName: string; footer: string }): Promise<BuiltReport> {
  const { now, days } = o;
  const opts = { days, paused: o.paused, hasStandingPolicy: o.hasStandingPolicy, hasInboundLink: true };
  const priorEnd = now - days * DAY;
  const [cur, prior, mandate] = await Promise.all([
    loadResultsBlock(ws, { ...opts, now }),
    loadResultsBlock(ws, { ...opts, now: priorEnd }),
    db.marketingMandate.findUnique({ where: { workspaceId: ws.id }, select: { currency: true } }),
  ]);
  const currency = mandate?.currency ?? "USD";
  const [pc, pp, wc, wp, heartbeat, opps] = await Promise.all([
    platformNumbers(ws.id, now - days * DAY, now, currency), platformNumbers(ws.id, priorEnd - days * DAY, priorEnd, currency),
    workSplit(ws.id, now - days * DAY, now), workSplit(ws.id, priorEnd - days * DAY, priorEnd),
    computeHeartbeat(db as unknown as HeartbeatDb, ws.id, now).catch(() => null),
    db.growthOpportunity.findMany({ where: { workspaceId: ws.id, mode: "live", mergedIntoId: null, receivedAt: { gte: new Date(now - days * DAY), lt: new Date(now) } }, select: { source: true }, take: 2000 }),
  ]);
  const bySource: Record<string, number> = {};
  for (const x of opps) bySource[x.source] = (bySource[x.source] ?? 0) + 1;
  // Prior-period summary only has an honest comparison if the workspace existed then.
  const existedBefore = ws.createdAt.getTime() <= priorEnd - days * DAY / 2;
  const report = buildUnifiedReport({
    kind: o.kind, businessName: o.businessName, now, days, current: cur.summary, prior: existedBefore ? prior.summary : null,
    platform: { current: pc, prior: existedBefore ? pp : null },
    work: { current: { ...wc, handedOff: cur.summary.handled.handedOff }, prior: existedBefore ? { ...wp, handedOff: prior.summary.handled.handedOff } : null },
    heartbeat, bySource,
  });
  return { report, mail: renderUnifiedReport(report, { url: o.url, footer: o.footer }) };
}

export const weeklyPeriodKey = (now: number) => isoWeekKey(new Date(now), "UTC");

/**
 * Weekly path used by sendDueDigests (claim on GrowthService.digestSentAt already won). Returns the mail to send, or a skip reason.
 * Claims the (workspace, weekly, ISO week) row first; `done` marks it sent, `release` frees it after a failed send.
 */
export async function prepareWeeklyReport(ws: AdsWorkspace, svc: { brief: unknown; status: string }, o: { now: number; origin: string; hasStandingPolicy: boolean }):
  Promise<{ skip: string } | { mail: BuiltReport["mail"]; done: () => Promise<void>; release: () => Promise<void> }> {
  const periodKey = weeklyPeriodKey(o.now);
  const recentRenewal = await db.growthReport.findFirst({ where: { workspaceId: ws.id, kind: "renewal", status: "sent", sentAt: { gte: new Date(o.now - WEEKLY_AFTER_RENEWAL_MS) } }, select: { id: true } });
  if (recentRenewal) return { skip: "renewal_report_just_sent" };
  const days = 7;
  try {
    await db.growthReport.create({ data: { workspaceId: ws.id, kind: "weekly", periodKey, periodStart: new Date(o.now - days * DAY), periodEnd: new Date(o.now), status: "sending" } });
  } catch (e) {
    if (isUniqueViolation(e)) return { skip: "already_sent_this_week" };
    throw e;
  }
  const where = { workspaceId_kind_periodKey: { workspaceId: ws.id, kind: "weekly", periodKey } };
  try {
    const name = await businessName(db, ws.id, parseBrief(svc.brief));
    const url = `${appBaseUrl(o.origin)}/ads/growth`;
    const built = await buildReportFor(ws, { kind: "weekly", now: o.now, days, url, paused: svc.status === "paused", hasStandingPolicy: o.hasStandingPolicy, businessName: name, footer: "You get this because you turned on the weekly results email. Turn it off on that page. It also replaces the results section of the Monday ad email." });
    return {
      mail: built.mail,
      done: async () => { await db.growthReport.update({ where, data: { status: "sent", sentAt: new Date(), report: built.report as unknown as object } }); },
      release: async () => { await db.growthReport.delete({ where }).catch(() => undefined); },
    };
  } catch (e) {
    await db.growthReport.delete({ where }).catch(() => undefined);
    throw e;
  }
}

// ---------- renewal-period report ----------
export const renewalPeriodKey = (invoiceId: string) => `invoice:${invoiceId}`;

/**
 * Called from the Stripe invoice webhook for a paid renewal invoice. Only queues (one row per invoice: replays are no-ops); the
 * cron sends it. Never throws: a report problem must never fail billing.
 */
export async function queueRenewalReport(workspaceId: string, invoiceId: string, now = new Date()): Promise<"queued" | "duplicate" | "error"> {
  try {
    const last = await db.growthReport.findFirst({ where: { workspaceId, kind: "renewal" }, orderBy: { periodEnd: "desc" }, select: { periodEnd: true } });
    const start = last ? last.periodEnd : new Date(now.getTime() - 30 * DAY);
    const clamped = new Date(Math.min(Math.max(start.getTime(), now.getTime() - 92 * DAY), now.getTime() - 7 * DAY));
    const r = await db.growthReport.createMany({ data: [{ workspaceId, kind: "renewal", periodKey: renewalPeriodKey(invoiceId), periodStart: clamped, periodEnd: now, status: "pending" }], skipDuplicates: true });
    return r.count ? "queued" : "duplicate";
  } catch (e) {
    console.error("[growth-report] queue renewal failed", workspaceId, invoiceId, e instanceof Error ? e.message : e);
    return "error";
  }
}

/** Hourly: send queued renewal reports. Off unless sys_renewal_report is on (pending rows wait; older than 7 days = skipped as stale). */
export async function sendPendingRenewalReports(origin: string, now = new Date(), deps: { send?: typeof sendAdsMail; limit?: number } = {}): Promise<{ sent: number; skipped?: string }> {
  const flag = await db.adsFeatureFlag.findUnique({ where: { key: RENEWAL_REPORT_FLAG }, select: { enabled: true } }).catch(() => null);
  if (!flag?.enabled) return { sent: 0, skipped: `flag ${RENEWAL_REPORT_FLAG} is off` };
  await db.growthReport.updateMany({ where: { kind: "renewal", status: "pending", createdAt: { lt: new Date(now.getTime() - RENEWAL_STALE_MS) } }, data: { status: "skipped", reason: "stale" } });
  const send = deps.send ?? sendAdsMail;
  const pending = await db.growthReport.findMany({ where: { kind: "renewal", status: "pending" }, orderBy: { createdAt: "asc" }, take: deps.limit ?? 20 });
  let sent = 0;
  for (const row of pending) {
    // Claim: pending -> sending is atomic, so overlapping cron runs can't both send.
    const claim = await db.growthReport.updateMany({ where: { id: row.id, status: "pending" }, data: { status: "sending" } });
    if (claim.count !== 1) continue;
    const skip = (reason: string) => db.growthReport.update({ where: { id: row.id }, data: { status: "skipped", reason } });
    try {
      const ws = await db.adsWorkspace.findUnique({ where: { id: row.workspaceId } });
      const owner = ws ? await db.user.findUnique({ where: { id: ws.ownerId }, select: { id: true, email: true } }) : null;
      if (!ws || ws.suspendedAt || !owner?.email) { await skip("no_recipient"); continue; }
      if (await db.adsEvent.findFirst({ where: { name: "email_unsubscribed", userId: owner.id }, select: { id: true } })) { await skip("unsubscribed"); continue; }
      const svc = await db.growthService.findUnique({ where: { workspaceId: ws.id }, select: { brief: true, status: true } });
      const policy = svc ? await db.growthPolicy.findFirst({ where: { workspaceId: ws.id, workflow: INQUIRY_WORKFLOW, scope: "standing", status: "active" }, select: { id: true } }) : null;
      const days = Math.max(7, Math.min(92, Math.round((row.periodEnd.getTime() - row.periodStart.getTime()) / DAY)));
      const name = await businessName(db, ws.id, parseBrief(svc?.brief));
      const built = await buildReportFor(ws, { kind: "renewal", now: row.periodEnd.getTime(), days, url: `${appBaseUrl(origin)}/ads/growth`, paused: svc?.status === "paused", hasStandingPolicy: Boolean(policy), businessName: name, footer: "You get this once per renewal so you can see what your subscription period produced." });
      await send({ to: owner.email, subject: built.mail.subject, text: built.mail.text, html: built.mail.html, headers: { "X-Komendly-Notice": "owner-growth-renewal-report" } });
      await db.growthReport.update({ where: { id: row.id }, data: { status: "sent", sentAt: new Date(), report: built.report as unknown as object } });
      sent++;
    } catch (e) {
      console.error("[growth-report] renewal send failed", row.id, e instanceof Error ? e.message : e);
      // Mail may or may not have left: failed is terminal (never auto-resend a possibly-sent email).
      await db.growthReport.update({ where: { id: row.id }, data: { status: "failed", reason: e instanceof Error ? e.message.slice(0, 200) : "error" } }).catch(() => undefined);
    }
  }
  return { sent };
}
