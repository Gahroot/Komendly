// WHO may edit ads (owner decision 2026-12-01: editing is PAID, never free for everyone).
// Allowed: a live paid subscription (any plan), OR a one-time editor pass bought in the last EDIT_PASS_DAYS, OR a running
// Unlimited week. Free-trial workspaces and $9-unlock-only buyers are locked (reason "none") and see the upsell card.
// Pure rule (decideEditAccess) + one Prisma read (canEditAds). Never trusts the browser: callers pass a workspace id they
// already checked membership for.
import { prisma } from "@/lib/prisma";
import { isPaidWorkspace, type PaidCheckWorkspace } from "./billing-gates";
import { unlimitedPassActive } from "./billing-config";
import { EDIT_PASS_DAYS, EDIT_PASS_NOTE } from "./edit-contract";
import { EDITOR_PASS_REFUNDED_NOTE } from "./billing-config";

export type EditAccessReason = "subscription" | "pass" | "unlimited" | "none";
export interface EditAccess {
  allowed: boolean;
  reason: EditAccessReason;
}

export interface EditAccessInput {
  workspace: PaidCheckWorkspace & { unlimitedUntil?: Date | null };
  /** createdAt of the newest ledger row with note EDIT_PASS_NOTE (null: never bought). */
  passBoughtAt: Date | null;
  /** createdAt of the newest EDITOR_PASS_REFUNDED_NOTE row (null: no refund). A pass bought before it no longer counts. */
  passRefundedAt?: Date | null;
  now?: Date;
}

const DAY_MS = 86_400_000;

/** When a pass bought at `boughtAt` stops working. */
export function editPassEndsAt(boughtAt: Date): Date {
  return new Date(boughtAt.getTime() + EDIT_PASS_DAYS * DAY_MS);
}

/** Pure: is a pass bought at `boughtAt` live at `now` (inside the window, and not voided by a later refund)? */
export function passIsLive(boughtAt: Date | null, refundedAt: Date | null | undefined, now: Date): boolean {
  if (!boughtAt) return false;
  if (refundedAt && refundedAt >= boughtAt) return false;
  return editPassEndsAt(boughtAt) > now;
}

/**
 * Pure decision. A suspended workspace never edits. Order: a plan wins (so its reason is "subscription" even when a pass
 * is also running), then the one-time pass, then an Unlimited week that is still running.
 */
export function decideEditAccess(input: EditAccessInput): EditAccess {
  const now = input.now ?? new Date();
  const ws = input.workspace;
  if (ws.suspendedAt) return { allowed: false, reason: "none" };
  if (isPaidWorkspace(ws)) return { allowed: true, reason: "subscription" };
  if (passIsLive(input.passBoughtAt, input.passRefundedAt, now)) return { allowed: true, reason: "pass" };
  if (unlimitedPassActive({ unlimitedUntil: ws.unlimitedUntil ?? null, suspendedAt: ws.suspendedAt ?? null }, now)) return { allowed: true, reason: "unlimited" };
  return { allowed: false, reason: "none" };
}

/** The newest editor-pass purchase and refund rows of a workspace inside the pass window (Prisma). */
export async function loadEditPassRows(workspaceId: string, now: Date = new Date()): Promise<{ boughtAt: Date | null; refundedAt: Date | null }> {
  const since = new Date(now.getTime() - EDIT_PASS_DAYS * DAY_MS);
  const rows = await prisma.creditLedger.findMany({
    where: { workspaceId, note: { in: [EDIT_PASS_NOTE, EDITOR_PASS_REFUNDED_NOTE] }, createdAt: { gte: since } },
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
  const workspace = await prisma.adsWorkspace.findUnique({ where: { id: workspaceId }, select: { adsPlan: true, subscriptionStatus: true, suspendedAt: true, unlimitedUntil: true } });
  if (!workspace) return { allowed: false, reason: "none" };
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
