// Web side of the activity feed and the alerts setting. The feed is the MarketingAction lines already written for the owner.
import { prisma } from "@/lib/prisma";
import { SHOWN_KINDS, feedItems, type FeedItem } from "./activity";
import { ALERTS_PREF_EVENT, ALERTS_SENDING, alertExample, parseAlertsPref, type AlertExample, type AlertsPref } from "./alerts";
import { loadPendingProposals } from "./approvals-server";
import type { RunningAccess } from "./server";

export interface FeedView {
  items: FeedItem[];
  alerts: { pref: AlertsPref | null; email: string | null; sending: boolean; example: AlertExample };
}

export async function loadFeed(a: RunningAccess, now: Date = new Date()): Promise<FeedView> {
  const [rows, prefEvent, pending, user] = await Promise.all([
    prisma.marketingAction.findMany({ where: { workspaceId: a.workspace.id, kind: { in: SHOWN_KINDS } }, orderBy: { createdAt: "desc" }, take: 80, select: { id: true, kind: true, summary: true, outcome: true, createdAt: true } }),
    prisma.adsEvent.findFirst({ where: { name: ALERTS_PREF_EVENT, workspaceId: a.workspace.id }, orderBy: { createdAt: "desc" }, select: { props: true } }),
    loadPendingProposals(a.workspace.id, now).catch(() => []),
    prisma.user.findUnique({ where: { id: a.userId }, select: { email: true } }),
  ]);
  return {
    items: feedItems(rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }))),
    alerts: { pref: prefEvent ? parseAlertsPref(prefEvent.props) : null, email: user?.email ?? null, sending: ALERTS_SENDING, example: alertExample(pending[0]?.props ?? null) },
  };
}

/** Records the owner's choice (newest wins). "email" and "off" are the only two. Nothing is sent: ALERTS_SENDING is false. */
export async function saveAlertsPref(a: RunningAccess, mode: AlertsPref): Promise<void> {
  await prisma.adsEvent.create({ data: { name: ALERTS_PREF_EVENT, workspaceId: a.workspace.id, userId: a.userId, props: { mode } } });
}
