// WHO may edit ads: the pure rule (edit-access.ts reads the rows on the web, engine/src/captain reads them in the engine).
// Pure TS: engine/Dockerfile COPYs this file.
import { isPaidWorkspace, type PaidCheckWorkspace } from "./billing-gates";
import { unlimitedPassActive } from "./billing-config";
import { EDIT_PASS_DAYS } from "./edit-contract";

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
