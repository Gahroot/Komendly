// Paid work: the single "paying customer" rule for the ad pipeline (bigger retry budgets, safe-template QC fallback,
// top claim tier). A workspace is paid once its CreditLedger has a top-up (e.g. the $9 unlock) or a plan grant
// (PAID_LEDGER_REASONS, shared with the claim order in queue/queue.ts). cleanup.ts paidWorkspaceIds is the same rule.
import type { Db } from "../db";
import { PAID_LEDGER_REASONS } from "../queue/fairness";
import { isFreeRun } from "./gift-policy";

/** Prisma filter for ledger rows that make a workspace paid. */
export const PAID_LEDGER_WHERE = { reason: { in: [...PAID_LEDGER_REASONS] } };

/** Workspaces that have paid at least once. */
export async function paidWorkspaceIds(db: Pick<Db, "creditLedger">): Promise<string[]> {
  const rows = await db.creditLedger.findMany({ where: PAID_LEDGER_WHERE, select: { workspaceId: true }, distinct: ["workspaceId"] });
  return rows.map((r) => r.workspaceId);
}

/** Workspace has a top-up or plan grant in its ledger. */
export async function workspaceHasPaid(db: Pick<Db, "creditLedger">, workspaceId: string): Promise<boolean> {
  const row = await db.creditLedger.findFirst({ where: { workspaceId, ...PAID_LEDGER_WHERE }, select: { id: true } });
  return row !== null;
}

/** Pure: a paid run, or a trial run of a workspace that has paid. Gift/nurture never. */
export function isPaidRunSync(run: { isTrial: boolean; kind?: string | null }, workspacePaid: boolean): boolean {
  if (isFreeRun(run)) return false;
  return !run.isTrial || workspacePaid;
}

export async function isPaidRun(db: Pick<Db, "creditLedger">, run: { isTrial: boolean; kind?: string | null; workspaceId: string }): Promise<boolean> {
  if (isFreeRun(run)) return false;
  if (!run.isTrial) return true;
  return workspaceHasPaid(db, run.workspaceId);
}
