// Read-only lookups for the ops agent: the customer's DB state (feeds the facts pack), runs, email history.
import { withHome } from "../../../src/lib/ads/client-workspaces";
import type { CustomerState } from "../../../src/lib/ops/agent/facts";
import { adBlocker } from "../../../src/lib/ops/agent/freshness";
import type { Db } from "../db";

const o = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const s = (v: unknown): string => (typeof v === "string" ? v : "");

export async function findCustomer(db: Db, q: { email?: string | null; userId?: string | null; workspaceId?: string | null }): Promise<{ userId: string; email: string; name: string | null; workspaceId: string | null } | null> {
  let user = q.userId ? await db.user.findUnique({ where: { id: q.userId }, select: { id: true, email: true, name: true } }) : null;
  if (!user && q.email) user = await db.user.findFirst({ where: { email: { equals: q.email.trim(), mode: "insensitive" } }, select: { id: true, email: true, name: true } });
  let wsId = q.workspaceId ?? null;
  if (!user && wsId) {
    const ws = await db.adsWorkspace.findUnique({ where: { id: wsId }, select: { ownerId: true } });
    if (ws) user = await db.user.findUnique({ where: { id: ws.ownerId }, select: { id: true, email: true, name: true } });
  }
  if (!user) return null;
  if (!wsId) wsId = (await db.adsWorkspace.findFirst({ where: { ownerId: user.id, parentWorkspaceId: null }, orderBy: { updatedAt: "desc" }, select: { id: true } }))?.id ?? null;
  return { userId: user.id, email: user.email, name: user.name ?? null, workspaceId: wsId };
}

export async function customerState(db: Db, q: { email?: string | null; userId?: string | null; workspaceId?: string | null }): Promise<CustomerState | null> {
  const c = await findCustomer(db, q);
  if (!c) return null;
  const rawWs = c.workspaceId ? await db.adsWorkspace.findUnique({ where: { id: c.workspaceId }, select: { id: true, parentWorkspaceId: true, name: true, adsPlan: true, subscriptionStatus: true, creditBalance: true } }) : null;
  const ws = rawWs ? await withHome(db, rawWs) : null;
  const payerId = ws ? (ws.parentWorkspaceId ?? ws.id) : null;
  const [ledger, runs, refunds, meta, mandate, unsub, sent, brand] = await Promise.all([
    payerId ? db.creditLedger.findMany({ where: { workspaceId: payerId, reason: { in: ["topup", "subscription_grant", "offer_bonus", "admin_adjust", "refund"] } }, orderBy: { createdAt: "desc" }, take: 20, select: { reason: true, delta: true, note: true, stripeRef: true, createdAt: true } }) : [],
    ws ? db.adRun.findMany({ where: { workspaceId: ws.id }, orderBy: { createdAt: "desc" }, take: 5, select: { id: true, status: true, createdAt: true, ads: { select: { status: true } } } }) : [],
    ws ? db.adsRefund.findMany({ where: { workspaceId: ws.id }, select: { amountCents: true, createdAt: true, reason: true } }) : [],
    ws ? db.metaConnection.findUnique({ where: { workspaceId: ws.id }, select: { id: true } }) : null,
    ws ? db.marketingMandate.findUnique({ where: { workspaceId: ws.id }, select: { launchedAt: true } }).catch(() => null) : null,
    db.adsEvent.findFirst({ where: { userId: c.userId, name: "email_unsubscribed" }, select: { id: true } }),
    db.adsEvent.findMany({ where: { userId: c.userId, name: "email_sent" }, orderBy: { createdAt: "desc" }, take: 6, select: { props: true, createdAt: true } }),
    ws ? db.brandProfile.findFirst({ where: { workspaceId: ws.id }, orderBy: { updatedAt: "desc" }, select: { name: true } }).catch(() => null) : null,
  ]);
  const day = (d: Date) => d.toISOString().slice(0, 10);
  return {
    email: c.email, name: c.name, workspaceId: ws?.id ?? null, businessName: (brand as { name?: string | null } | null)?.name ?? ws?.name ?? null,
    plan: ws?.adsPlan ?? null, subscriptionStatus: ws?.subscriptionStatus ?? null, creditBalance: ws?.creditBalance ?? null,
    purchases: ledger.filter((l) => l.reason !== "admin_adjust" && l.reason !== "refund").map((l) => `${day(l.createdAt)} ${l.reason}${l.note ? ` (${l.note})` : ""} +${l.delta} credits`),
    runs: runs.map((r) => ({ id: r.id, status: r.status, createdAt: r.createdAt.toISOString(), totalAds: r.ads.length, readyAds: r.ads.filter((a) => a.status === "ready").length, failedAds: r.ads.filter((a) => a.status === "failed" || a.status === "failed_qc").length })),
    refunds: refunds.map((r) => `${day(r.createdAt)} $${(r.amountCents / 100).toFixed(2)}${r.reason ? ` (${r.reason})` : ""}`),
    goodwillGranted: ledger.filter((l) => l.reason === "admin_adjust" && l.delta > 0).map((l) => `${day(l.createdAt)} +${l.delta} (${l.note ?? ""})`),
    metaConnected: ws ? Boolean(meta) : null, adsLive: ws ? Boolean(mandate?.launchedAt) : null,
    optedOut: Boolean(unsub),
    recentEmails: sent.map((e) => `${day(e.createdAt)} "${s(o(e.props).subject)}"`),
  };
}

export async function runDetail(db: Db, runId: string, workspaceId: string | null): Promise<Record<string, unknown> | null> {
  const r = await db.adRun.findUnique({ where: { id: runId }, select: { id: true, workspaceId: true, status: true, url: true, isTrial: true, kind: true, error: true, createdAt: true, completedAt: true, ads: { select: { id: true, kind: true, status: true, index: true, qcReport: true, _count: { select: { assets: true } } }, orderBy: { index: "asc" } } } });
  if (!r || (workspaceId && r.workspaceId !== workspaceId)) return null;
  const all = await db.adJob.findMany({ where: { runId }, orderBy: { createdAt: "desc" }, take: 400, select: { id: true, type: true, adId: true, status: true, attempts: true, lastError: true, createdAt: true } });
  const ads = r.ads.map((a) => ({ id: a.id, kind: a.kind, status: a.status, index: a.index, files: a._count.assets, now: adBlocker({ id: a.id, status: a.status, files: a._count.assets, qcReport: a.qcReport }, all) }));
  const blocked = ads.filter((a) => a.now.state !== "ok");
  return {
    id: r.id, status: r.status, url: r.url, isTrial: r.isTrial, kind: r.kind, error: r.error, createdAt: r.createdAt, completedAt: r.completedAt,
    adsReady: ads.length - blocked.length, adsTotal: ads.length,
    blockedAds: blocked.map((a) => ({ id: a.id, kind: a.kind, status: a.status, files: a.files, currentBlocker: `${a.now.state}: ${a.now.detail}` })),
    newestJobs: all.slice(0, 15).map((j) => ({ ...j, lastError: j.lastError?.slice(0, 200) ?? null })),
  };
}

export async function emailHistory(db: Db, email: string): Promise<string[]> {
  const c = await findCustomer(db, { email });
  const [inbound, outbound] = await Promise.all([
    db.adsEvent.findMany({ where: { name: "email_replied", props: { path: ["from"], equals: email.trim().toLowerCase() } }, orderBy: { createdAt: "desc" }, take: 6, select: { props: true, createdAt: true } }),
    c ? db.adsEvent.findMany({ where: { userId: c.userId, name: { in: ["email_sent", "email_auto_replied", "ops_action"] } }, orderBy: { createdAt: "desc" }, take: 10, select: { name: true, props: true, createdAt: true } }) : [],
  ]);
  const rows = [
    ...inbound.map((e) => ({ at: e.createdAt, line: `THEM: "${s(o(e.props).subject)}": ${s(o(e.props).text).replace(/\s+/g, " ").slice(0, 300)}` })),
    ...outbound.map((e) => ({ at: e.createdAt, line: `US (${e.name}): ${s(o(e.props).subject) || s(o(e.props).tool) || ""} ${s(o(e.props).category)}`.trim() })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  return rows.map((r) => `${r.at.toISOString().slice(0, 16)} ${r.line}`);
}
