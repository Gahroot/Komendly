// Paid work: the single "paying customer" rule for the ad pipeline (bigger retry budgets, safe-template QC fallback,
// top claim tier). A workspace is paid once its CreditLedger has a top-up (e.g. the $9 unlock) or a plan grant
// (PAID_LEDGER_REASONS, shared with the claim order in queue/queue.ts). cleanup.ts paidWorkspaceIds is the same rule.
import { billTo, withClients } from "../../../src/lib/ads/client-workspaces";
import type { Db } from "../db";
import { PAID_LEDGER_REASONS } from "../queue/fairness";
import { GIFT_KIND, isFreeRun, NURTURE_KIND } from "./gift-policy";

/** Prisma filter for ledger rows that make a workspace paid. */
export const PAID_LEDGER_WHERE = { reason: { in: [...PAID_LEDGER_REASONS] } };

/** Free side runs (gift/nurture): never paid work, whoever's workspace they sit in. */
export const FREE_RUN_KINDS = [GIFT_KIND, NURTURE_KIND];

/** Subscription states that keep a plan live (mirrors src/lib/ads/billing-gates.ts isPaidWorkspace). */
export const LIVE_PLAN_STATUSES = ["active", "trialing", "past_due"];

/**
 * Prisma filter: a workspace on a live plan right now, however the plan was granted (Stripe, or an internal/admin
 * grant that leaves only admin_adjust rows in the ledger), or inside an unlimited week. Trial workspaces never match.
 */
export function livePlanWhere(now: Date) {
  return { suspendedAt: null, OR: [{ adsPlan: { notIn: ["trial", "none"] }, subscriptionStatus: { in: LIVE_PLAN_STATUSES } }, { unlimitedUntil: { gt: now } }] };
}

/** Workspaces with a top-up or plan grant in the ledger (paid at least once). */
export async function ledgerPaidWorkspaceIds(db: Pick<Db, "creditLedger">): Promise<string[]> {
  const rows = await db.creditLedger.findMany({ where: PAID_LEDGER_WHERE, select: { workspaceId: true }, distinct: ["workspaceId"] });
  return rows.map((r) => r.workspaceId);
}

/** Workspaces on a live plan now (see livePlanWhere). */
export async function planWorkspaceIds(db: Pick<Db, "adsWorkspace">, now: Date = new Date()): Promise<string[]> {
  const rows = await db.adsWorkspace.findMany({ where: livePlanWhere(now), select: { id: true } });
  return rows.map((r) => r.id);
}

/** Workspaces that have paid at least once (ledger rule; ops agent / refill use this as is). */
export async function paidWorkspaceIds(db: Pick<Db, "creditLedger">): Promise<string[]> {
  return ledgerPaidWorkspaceIds(db);
}

/**
 * File keeping and delivery healing: ledger-paid workspaces plus those on a live plan now (e.g. an internal account
 * given a plan by hand, whose ledger has only admin_adjust rows: its packs were swept and never restored before).
 */
export async function paidOrPlanWorkspaceIds(db: Pick<Db, "creditLedger" | "adsWorkspace">, now: Date = new Date()): Promise<string[]> {
  const [ledger, plan] = await Promise.all([ledgerPaidWorkspaceIds(db), planWorkspaceIds(db, now)]);
  return withClients(db, [...new Set([...ledger, ...plan])]);
}

/**
 * Prisma Ad filter: ads whose files the cleanup sweep keeps. Every ad of a ledger-paid workspace (unchanged), and the
 * paid work of a workspace that is only on a plan: not its free gift/nurture runs, which keep their TTL.
 */
export function keptAdWhere(ledgerPaid: string[], planPaid: string[]) {
  const or: object[] = [];
  if (ledgerPaid.length) or.push({ workspaceId: { in: ledgerPaid } });
  if (planPaid.length) or.push({ workspaceId: { in: planPaid }, run: { kind: { notIn: FREE_RUN_KINDS } } });
  return or.length ? { OR: or } : null;
}

/** Workspace has a top-up or plan grant in its ledger (resolves client workspaces to their home). */
export async function workspaceHasPaid(db: Pick<Db, "creditLedger"> & Partial<Pick<Db, "adsWorkspace">>, workspaceId: string): Promise<boolean> {
  const payer = db.adsWorkspace ? await billTo(db as Pick<Db, "adsWorkspace">, workspaceId) : workspaceId;
  const row = await db.creditLedger.findFirst({ where: { workspaceId: payer, ...PAID_LEDGER_WHERE }, select: { id: true } });
  return row !== null;
}

/** Pure: a paid run, or a trial run of a workspace that has paid. Gift/nurture never. */
export function isPaidRunSync(run: { isTrial: boolean; kind?: string | null }, workspacePaid: boolean): boolean {
  if (isFreeRun(run)) return false;
  return !run.isTrial || workspacePaid;
}

export async function isPaidRun(db: Pick<Db, "creditLedger"> & Partial<Pick<Db, "adsWorkspace">>, run: { isTrial: boolean; kind?: string | null; workspaceId: string }): Promise<boolean> {
  if (isFreeRun(run)) return false;
  if (!run.isTrial) return true;
  return workspaceHasPaid(db, run.workspaceId);
}
