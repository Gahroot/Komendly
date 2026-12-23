// DB loader for /admin/ads/signups; row logic lives in signups.ts.
import { prisma } from "@/lib/prisma";
import { sanitizeFirstTouch, type FirstTouch } from "@/lib/analytics/first-touch";
import { loadSpamUserIds } from "@/lib/spam-accounts";
import { resolveMetaNames } from "./meta-insights";
import { buildSignupRow, filterSignupRows, type SignupFilter, type SignupView } from "./signups";

const EVENT_NAMES = ["trial_started", "first_ad_ready", "run_completed", "export_downloaded", "upsell_shown", "checkout_started", "purchased", "renewed", "paid_converted", "churned"];

function touchOf(props: unknown): FirstTouch | null {
  const p = (props ?? {}) as { firstTouch?: unknown; meta?: { firstTouch?: unknown } };
  const t = p.firstTouch ?? p.meta?.firstTouch;
  return sanitizeFirstTouch(t);
}

function groupByWorkspace<T extends { workspaceId: string | null }>(rows: readonly T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const r of rows) {
    if (!r.workspaceId) continue;
    let bucket = map.get(r.workspaceId);
    if (!bucket) { bucket = []; map.set(r.workspaceId, bucket); }
    bucket.push(r);
  }
  return map;
}

/** Sign-ups in [from, to), filtered, newest first, plus Meta id -> name map (empty without token). */
export async function loadSignups(from: Date, to: Date, filter: SignupFilter): Promise<{ rows: SignupView[]; total: number; names: Map<string, string> }> {
  const signedUp = await prisma.adsEvent.findMany({
    where: { name: "signed_up", createdAt: { gte: from, lt: to }, workspaceId: { not: null } },
    orderBy: { createdAt: "desc" },
    take: 2000,
    select: { workspaceId: true, userId: true, props: true, createdAt: true },
  });
  if (signedUp.length === 0) return { rows: [], total: 0, names: new Map() };
  const ids = [...new Set(signedUp.map((s) => s.workspaceId).filter((x): x is string => !!x))];
  const userIds = [...new Set(signedUp.map((s) => s.userId).filter((x): x is string => !!x))];
  const [users, workspaces, events, runs, adCounts, spam] = await Promise.all([
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true, emailVerifiedAt: true } }) : Promise.resolve([]),
    ids.length ? prisma.adsWorkspace.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, adsPlan: true, subscriptionStatus: true, stripeSubscriptionId: true, canceledAt: true } }) : Promise.resolve([]),
    ids.length ? prisma.adsEvent.findMany({ where: { workspaceId: { in: ids }, name: { in: EVENT_NAMES } }, select: { workspaceId: true, name: true, props: true, createdAt: true } }) : Promise.resolve([]),
    ids.length ? prisma.adRun.findMany({ where: { workspaceId: { in: ids } }, select: { workspaceId: true, url: true, isTrial: true, status: true, createdAt: true, firstAdAt: true, completedAt: true } }) : Promise.resolve([]),
    ids.length ? prisma.ad.groupBy({ by: ["workspaceId", "status"], where: { workspaceId: { in: ids } }, _count: true }) : Promise.resolve([]),
    loadSpamUserIds(prisma).then((x) => new Set(x)),
  ]);
  const userById = new Map(users.map((u) => [u.id, u]));
  const wsById = new Map(workspaces.map((w) => [w.id, w]));
  const eventsByWs = groupByWorkspace(events);
  const runsByWs = groupByWorkspace(runs);
  const countsByWs = new Map<string, { ready: number; total: number }>();
  for (const c of adCounts) {
    const cur = countsByWs.get(c.workspaceId) ?? { ready: 0, total: 0 };
    cur.total += c._count;
    if (c.status === "ready") cur.ready += c._count;
    countsByWs.set(c.workspaceId, cur);
  }
  const all = signedUp.flatMap((s) => {
    const id = s.workspaceId;
    if (!id) return [];
    const u = s.userId ? userById.get(s.userId) : undefined;
    const w = wsById.get(id);
    const counts = countsByWs.get(id);
    return [buildSignupRow({
      userId: s.userId,
      email: u?.email ?? null,
      isSpam: !!s.userId && spam.has(s.userId),
      emailVerifiedAt: u?.emailVerifiedAt ?? null,
      workspaceId: id,
      workspaceName: w?.name ?? null,
      signedUpAt: s.createdAt,
      touch: touchOf(s.props),
      events: eventsByWs.get(id) ?? [],
      runs: runsByWs.get(id) ?? [],
      adsReady: counts?.ready ?? 0,
      adsTotal: counts?.total ?? 0,
      workspace: w ?? null,
    })];
  });
  const rows = filterSignupRows(all, filter);
  const metaIds = rows.filter((r) => r.isMeta).flatMap((r) => [r.utmCampaign, r.utmContent, r.utmTerm].filter((x): x is string => !!x));
  const names = metaIds.length ? await resolveMetaNames(metaIds) : new Map<string, string>();
  return { rows, total: all.length, names };
}
