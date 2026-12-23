// WHO may edit ads (owner decision 2026-12-01: editing is PAID, never free for everyone).
// Allowed: a live paid subscription (any plan), OR a one-time editor pass bought in the last EDIT_PASS_DAYS, OR a running
// Unlimited week. Free-trial workspaces and $9-unlock-only buyers are locked (reason "none") and see the upsell card.
// Pure rule (decideEditAccess, edit-access-rule.ts) + one Prisma read (canEditAds). Never trusts the browser: callers pass a workspace id they
// already checked membership for.
import { prisma } from "@/lib/prisma";
import { billTo, withHome } from "./client-workspaces";
import { EDIT_PASS_DAYS, EDIT_PASS_NOTE } from "./edit-contract";
import { EDITOR_PASS_REFUNDED_NOTE } from "./billing-config";
import { decideEditAccess, editPassEndsAt, passIsLive } from "./edit-access-rule";

export * from "./edit-access-rule";

const DAY_MS = 86_400_000;

/** The newest editor-pass purchase and refund rows of a workspace inside the pass window (Prisma). */
export async function loadEditPassRows(workspaceId: string, now: Date = new Date()): Promise<{ boughtAt: Date | null; refundedAt: Date | null }> {
  const since = new Date(now.getTime() - EDIT_PASS_DAYS * DAY_MS);
  const rows = await prisma.creditLedger.findMany({
    where: { workspaceId: await billTo(prisma, workspaceId), note: { in: [EDIT_PASS_NOTE, EDITOR_PASS_REFUNDED_NOTE] }, createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    select: { note: true, createdAt: true },
    take: 20,
  });
  return {
    boughtAt: rows.find((r) => r.note === EDIT_PASS_NOTE)?.createdAt ?? null,
    refundedAt: rows.find((r) => r.note === EDITOR_PASS_REFUNDED_NOTE)?.createdAt ?? null,
  };
}

/** May this workspace edit ads right now? Reads the workspace and the ledger; unknown workspace = not allowed. */
export async function canEditAds(workspaceId: string): Promise<{ allowed: boolean; reason: "subscription" | "pass" | "unlimited" | "none" }> {
  const row = await prisma.adsWorkspace.findUnique({ where: { id: workspaceId }, select: { adsPlan: true, subscriptionStatus: true, suspendedAt: true, unlimitedUntil: true, parentWorkspaceId: true } });
  if (!row) return { allowed: false, reason: "none" };
  const workspace = await withHome(prisma, row);
  const now = new Date();
  // A live plan or Unlimited week needs no ledger read.
  const early = decideEditAccess({ workspace, passBoughtAt: null, now });
  if (early.allowed) return early;
  if (workspace.suspendedAt) return early;
  const { boughtAt, refundedAt } = await loadEditPassRows(workspaceId, now);
  return decideEditAccess({ workspace, passBoughtAt: boughtAt, passRefundedAt: refundedAt, now });
}

/** When the running pass ends (null: no live pass). For the "your pass runs until ..." line. */
export async function editPassEndsFor(workspaceId: string, now: Date = new Date()): Promise<Date | null> {
  const { boughtAt, refundedAt } = await loadEditPassRows(workspaceId, now);
  return boughtAt && passIsLive(boughtAt, refundedAt, now) ? editPassEndsAt(boughtAt) : null;
}
