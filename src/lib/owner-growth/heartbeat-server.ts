// Owner growth service: work heartbeat, DB side (db injected so the engine runs it with its own client; no Next imports).
// computeHeartbeat = read-only facts -> classification (the weekly report uses it too). runHeartbeatTick = once a day per
// workspace: record the classification, and for an owner-fixable block send ONE self-service remediation email, deduped by a
// stable key (claim row first) and suppressed when repetitive or when another notice already told the owner.
// Flag sys_work_heartbeat (EMERGENCY_FLAGS): missing/off/unreadable = the tick does nothing (fail closed).
import type { Prisma, PrismaClient } from "@prisma/client";
import { GROWTH_ACTION_KINDS as K, HEARTBEAT_FLAG, parseBrief } from "./contracts";
import { classifyHeartbeat, NON_WORK_KINDS, remediationKey, remediationMail, remediationSuppressed, type Heartbeat, type HeartbeatFacts, type RemediationHistory, type WorkCounts } from "./heartbeat";
import { briefGaps } from "./onboarding";

export type HeartbeatDb = Pick<PrismaClient, "adsWorkspace" | "growthService" | "growthActionAttempt" | "growthOpportunity" | "growthPolicy" | "growthReport" | "marketingAction" | "marketingMandate" | "metaConnection" | "metaPublish" | "googlePublish" | "adsEvent" | "user" | "adsFeatureFlag">;
export interface HeartbeatDeps {
  db: HeartbeatDb;
  now?: () => number;
  /** Sends one email. Throwing = not sent (the claim is released so a later tick can retry). */
  send: (m: { to: string; subject: string; text: string; html: string; headers: Record<string, string> }) => Promise<void>;
  appUrl: string;
}
const DAY = 86_400_000;

async function countWork(db: HeartbeatDb, workspaceId: string, since: Date, until: Date): Promise<WorkCounts> {
  const window = { gte: since, lt: until };
  const [marketingActions, attemptsSent, metaPub, googlePub, reports] = await Promise.all([
    db.marketingAction.count({ where: { workspaceId, outcome: "done", kind: { notIn: [...NON_WORK_KINDS] }, createdAt: window } }),
    // Live sends only: dry runs and test rows are not work done for a real customer.
    db.growthActionAttempt.count({ where: { workspaceId, mode: "live", state: { in: ["sent", "confirmed"] }, sentAt: window } }),
    db.metaPublish.count({ where: { status: "published", ad: { workspaceId }, createdAt: window } }),
    db.googlePublish.count({ where: { workspaceId, status: "published", createdAt: window } }),
    db.growthReport.count({ where: { workspaceId, status: "sent", sentAt: window } }),
  ]);
  return { marketingActions, attemptsSent, publishes: metaPub + googlePub, reports };
}

/** Facts for one workspace (counts exclude the current moment's future; windows end at `now`). */
export async function loadHeartbeatFacts(db: HeartbeatDb, workspaceId: string, now: number): Promise<HeartbeatFacts | null> {
  const ws = await db.adsWorkspace.findUnique({ where: { id: workspaceId }, select: { id: true, ownerId: true, subscriptionStatus: true, adsPlan: true, suspendedAt: true, createdAt: true } });
  if (!ws) return null;
  const until = new Date(now);
  const [service, mandate, conn, c7, c14, policy, waiting, inq, winback] = await Promise.all([
    db.growthService.findUnique({ where: { workspaceId }, select: { status: true, brief: true, createdAt: true } }),
    db.marketingMandate.findUnique({ where: { workspaceId }, select: { status: true, state: true, createdAt: true } }),
    db.metaConnection.findUnique({ where: { workspaceId }, select: { id: true } }),
    countWork(db, workspaceId, new Date(now - 7 * DAY), until),
    countWork(db, workspaceId, new Date(now - 14 * DAY), until),
    db.growthPolicy.findFirst({ where: { workspaceId, workflow: "inquiry_reply", scope: "standing", status: "active" }, select: { expiresAt: true } }),
    db.growthActionAttempt.findMany({ where: { workspaceId, mode: "live", state: "needs_approval" }, select: { createdAt: true }, orderBy: { createdAt: "asc" }, take: 200 }),
    db.growthOpportunity.count({ where: { workspaceId, mode: "live", mergedIntoId: null, receivedAt: { gte: new Date(now - 14 * DAY) } } }),
    db.adsEvent.findFirst({ where: { userId: ws.ownerId, name: "winback_email_sent", createdAt: { gte: new Date(now - 14 * DAY) } }, select: { id: true } }),
  ]);
  const sub = ws.subscriptionStatus === "past_due" ? "past_due" : ["active", "trialing"].includes(ws.subscriptionStatus) && !ws.suspendedAt ? "active" : "inactive";
  const starts = [service?.createdAt, mandate?.createdAt].filter((d): d is Date => Boolean(d)).map((d) => d.getTime());
  const began = starts.length ? Math.min(...starts) : ws.createdAt.getTime();
  const expired = Boolean(policy?.expiresAt && policy.expiresAt.getTime() <= now);
  return {
    now, ageDays: Math.max(0, Math.floor((now - began) / DAY)), pausedByOwner: service?.status === "paused" || mandate?.status === "paused" || mandate?.status === "stopped",
    subscription: sub, counts7: c7, counts14: c14,
    expectsAds: mandate?.status === "active", metaConnected: Boolean(conn), mandateState: mandate?.state ?? null,
    briefGaps: service ? briefGaps(parseBrief(service.brief)) : [], approvalsWaiting: waiting.length,
    oldestApprovalHours: waiting[0] ? Math.floor((now - waiting[0].createdAt.getTime()) / 3_600_000) : 0,
    policyExpired: expired, inquiries14: inq,
    // team-ops emails the owner on every mandate state change (needs_reconnect included); winback emails failed payments.
    coveredBy: { teamNotice: mandate?.state === "needs_reconnect", winback: Boolean(winback) },
  };
}

export async function computeHeartbeat(db: HeartbeatDb, workspaceId: string, now: number): Promise<Heartbeat | null> {
  const f = await loadHeartbeatFacts(db, workspaceId, now);
  return f && classifyHeartbeat(f);
}

const flagOn = async (db: HeartbeatDb) => Boolean((await db.adsFeatureFlag.findUnique({ where: { key: HEARTBEAT_FLAG } }).catch(() => null))?.enabled);
const dayKey = (now: number) => new Date(now).toISOString().slice(0, 10);
export const heartbeatId = (workspaceId: string, now: number) => `hb:${workspaceId}:${dayKey(now)}`;
const asJson = (v: unknown) => v as Prisma.InputJsonObject;

export interface HeartbeatTick { checked: number; working: number; idle: number; blocked: number; emailed: number; suppressed: Record<string, number> }

let running = false;
export async function heartbeatTick(d: HeartbeatDeps, o: { limit?: number } = {}): Promise<HeartbeatTick | null> {
  if (running) return null;
  running = true;
  try {
    const { db } = d;
    const now = (d.now ?? Date.now)();
    const out: HeartbeatTick = { checked: 0, working: 0, idle: 0, blocked: 0, emailed: 0, suppressed: {} };
    if (!(await flagOn(db))) return out;
    const ids = new Set<string>();
    for (const s of await db.growthService.findMany({ select: { workspaceId: true }, take: 1000 })) ids.add(s.workspaceId);
    for (const m of await db.marketingMandate.findMany({ where: { status: "active" }, select: { workspaceId: true }, take: 1000 })) ids.add(m.workspaceId);
    for (const workspaceId of [...ids].slice(0, o.limit ?? 500)) {
      try {
        const ws = await db.adsWorkspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true, adsPlan: true, subscriptionStatus: true, suspendedAt: true } });
        if (!ws || ws.adsPlan === "trial" || !["active", "trialing", "past_due"].includes(ws.subscriptionStatus) || ws.suspendedAt) continue; // only paying workspaces
        // One heartbeat per workspace per day (the claim row is also the record).
        const claim = await db.adsEvent.createMany({ data: [{ id: heartbeatId(workspaceId, now), name: "work_heartbeat", workspaceId, userId: ws.ownerId, props: {} }], skipDuplicates: true });
        if (!claim.count) continue;
        const f = await loadHeartbeatFacts(db, workspaceId, now);
        if (!f) continue;
        const h = classifyHeartbeat(f);
        await db.adsEvent.update({ where: { id: heartbeatId(workspaceId, now) }, data: { props: asJson({ status: h.status, reason: h.reason, work7: h.work7, work14: h.work14, detail: h.detail }) } });
        out.checked++;
        if (h.status === "working") out.working++; else if (h.status === "idle_by_design") out.idle++; else out.blocked++;
        if (h.status !== "blocked") continue;
        const sent = await db.adsEvent.findMany({ where: { workspaceId, name: "work_remediation_sent", createdAt: { gte: new Date(now - 60 * DAY) } }, select: { createdAt: true, props: true }, take: 20 });
        const history: RemediationHistory[] = sent.map((r) => ({ sentAt: r.createdAt.getTime(), reason: String((r.props as { reason?: string } | null)?.reason ?? "") }));
        const why = remediationSuppressed(h, history, now);
        if (why) { out.suppressed[why] = (out.suppressed[why] ?? 0) + 1; continue; }
        const owner = await db.user.findUnique({ where: { id: ws.ownerId }, select: { email: true } });
        if (!owner?.email) { out.suppressed.no_email = (out.suppressed.no_email ?? 0) + 1; continue; }
        // Claim by stable key BEFORE sending: a replay or overlapping tick can't send it twice.
        const key = remediationKey(workspaceId, h.reason!, now);
        const won = await db.adsEvent.createMany({ data: [{ id: key, name: "work_remediation_sent", workspaceId, userId: ws.ownerId, props: asJson({ reason: h.reason, at: now }) }], skipDuplicates: true });
        if (!won.count) { out.suppressed.already_sent = (out.suppressed.already_sent ?? 0) + 1; continue; }
        try {
          await d.send(remediationMail(h, { to: owner.email, appUrl: d.appUrl }));
        } catch (e) {
          await db.adsEvent.deleteMany({ where: { id: key } }); // not sent: release so tomorrow can retry
          console.error("[work-heartbeat] send failed", workspaceId, e instanceof Error ? e.message : e);
          continue;
        }
        out.emailed++;
        await db.marketingAction.create({ data: { workspaceId, role: "leads", kind: K.remediationSent, summary: `Told you what was blocking Ozzy: ${h.detail}`, outcome: "done", dedupeKey: key, evidence: asJson({ reason: h.reason }) } }).catch(() => null);
      } catch (e) {
        console.error("[work-heartbeat] workspace failed", workspaceId, e instanceof Error ? e.message : e);
      }
    }
    return out;
  } finally {
    running = false;
  }
}
