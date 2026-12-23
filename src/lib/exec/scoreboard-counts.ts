// Executive scoreboard counts (signups, finished free packs, unlocks), read-only, internal/test/spam accounts excluded.
// A finished free pack is a workspace whose trial AdRun completed (completed/partial), never a first_ad_ready event (one per ad).
// An unlock is a real (non-internal) workspace with a purchase that was not fully refunded. Pure TS + loose db (engine copies src/lib/exec/).
/* eslint-disable @typescript-eslint/no-explicit-any */
import { isInternalAccount } from "../revenue/economics";
import { loadSpamUserIds } from "../spam-accounts";
import { fullyRefundedWorkspaces } from "./refunded-payers";
import { asObj, type ExecDb } from "./types";

export interface ScoreboardCounts { signups30d: number; first30d: number; unlocks: number }

export async function loadScoreboardCounts(db: ExecDb, now: Date): Promise<ScoreboardCounts> {
  const since = new Date(now.getTime() - 30 * 86_400_000);
  const [signups, runs, purchases, spamUserIds] = await Promise.all([
    db.adsEvent.findMany({ where: { name: "signed_up", createdAt: { gte: since } }, select: { workspaceId: true, userId: true } }),
    db.adRun.findMany({ where: { isTrial: true, status: { in: ["completed", "partial"] }, createdAt: { gte: since } }, select: { id: true, workspaceId: true } }),
    db.adsEvent.findMany({ where: { name: "purchased", workspaceId: { not: null } }, orderBy: { createdAt: "asc" }, select: { workspaceId: true, props: true } }),
    loadSpamUserIds(db),
  ]);
  const wsIds = [...new Set<string>([...signups, ...runs, ...purchases].map((r: any) => r.workspaceId).filter(Boolean))];
  const owners: any[] = wsIds.length ? await db.adsWorkspace.findMany({ where: { id: { in: wsIds } }, select: { id: true, ownerId: true } }) : [];
  const userIds = [...new Set<string>([...owners.map((o) => o.ownerId), ...signups.map((s: any) => s.userId)].filter(Boolean))];
  const users: any[] = userIds.length ? await db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true } }) : [];
  const internalUser = new Set<string>([...users.filter((u) => isInternalAccount(u.email)).map((u) => u.id), ...spamUserIds]);
  const internalWs = new Set<string>(owners.filter((o) => internalUser.has(o.ownerId)).map((o) => o.id));
  const real = (r: any) => (r.workspaceId ? !internalWs.has(r.workspaceId) : !!r.userId && !internalUser.has(r.userId));

  const signupKeys = new Set<string>(signups.filter(real).map((s: any) => s.workspaceId ?? `u:${s.userId}`));
  const first30d = new Set<string>(runs.filter(real).map((r: any) => r.workspaceId)).size; // a retried free pack still counts once
  const firstPay = new Map<string, number>();
  for (const p of purchases.filter(real)) if (!firstPay.has(p.workspaceId)) firstPay.set(p.workspaceId, Number(asObj(p.props).amountCents ?? 0) || 0);
  const refunds: any[] = firstPay.size ? await db.adsRefund.findMany({ where: { workspaceId: { in: [...firstPay.keys()] } }, select: { workspaceId: true, amountCents: true } }) : [];
  const refunded = fullyRefundedWorkspaces(firstPay, refunds);
  return { signups30d: signupKeys.size, first30d, unlocks: [...firstPay.keys()].filter((w) => !refunded.has(w)).length };
}
