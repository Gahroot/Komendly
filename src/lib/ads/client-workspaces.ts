// Client workspaces (Agency): one login, one plan and one credit balance, and a separate workspace per client. A client workspace
// keeps its own brands, chats, ads, memory, limits and Meta/Google connections; its plan and credits always come from the home
// workspace (parentWorkspaceId). The client row's own plan/credit columns stay at their defaults, so revenue counts, renewals and
// emails see one customer. Read plan or credit fields of a row that may be a client only through withHome / withHomes.
// Pure TS + structural db types: shared by the web app and the engine (engine/Dockerfile copies it).
import { getPlan, type AdsPlanKey } from "./billing-config";
import { isPaidWorkspace } from "./billing-gates";

/** Readable by the page (not httpOnly) so an open tab notices a switch made in another tab. Never trusted: membership is checked. */
export const ACTIVE_WORKSPACE_COOKIE = "kmd_ws";
/** Switch it on for one home workspace on any plan (AdsFeatureFlag). */
export const clientWorkspacesFlag = (homeId: string) => `client_workspaces:${homeId}`;
export const CLIENT_WORKSPACE_LIMIT = 10;
const CLIENT_PLANS: readonly AdsPlanKey[] = ["agency"];

const FROM_HOME = ["adsPlan", "subscriptionStatus", "currentPeriodEnd", "canceledAt", "unlimitedUntil", "creditBalance", "studioFreeVideos", "trialUsedAt", "studioOfferReadyAt"] as const;
type Row = { parentWorkspaceId?: string | null; suspendedAt?: Date | null };

/** Pure: the client row with its home's plan and credits. Only fields the row already has are filled; either one suspended = suspended. */
export function overlayHome<T extends Row>(ws: T, home: object | null | undefined): T {
  const h = home as Record<string, unknown> | null | undefined;
  const out: Record<string, unknown> = { ...ws };
  // Home gone: no plan and no credits, never the row's own defaults (they would look like a fresh free account).
  const missing: Record<string, unknown> = { adsPlan: "none", subscriptionStatus: "none", creditBalance: 0, studioFreeVideos: 0, trialUsedAt: new Date(0) };
  for (const k of FROM_HOME) if (k in ws) out[k] = h ? h[k] : (missing[k] ?? null);
  if ("suspendedAt" in ws) out.suspendedAt = ws.suspendedAt ?? (h?.suspendedAt as Date | null | undefined) ?? null;
  return out as T;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- structural: web client, engine client and transactions all fit
type Db = { adsWorkspace: { findUnique(a: any): PromiseLike<any>; findMany?(a: any): PromiseLike<any[]> } };

/** The workspace whose plan and credits pay for this one (itself unless it is a client workspace). */
export async function billTo(db: Db, workspaceId: string): Promise<string> {
  const ws = (await db.adsWorkspace.findUnique({ where: { id: workspaceId }, select: { parentWorkspaceId: true } })) as { parentWorkspaceId?: string | null } | null;
  return ws?.parentWorkspaceId ?? workspaceId;
}

const HOME_SELECT = {
  id: true,
  suspendedAt: true,
  adsPlan: true,
  subscriptionStatus: true,
  currentPeriodEnd: true,
  canceledAt: true,
  unlimitedUntil: true,
  creditBalance: true,
  studioFreeVideos: true,
  trialUsedAt: true,
  studioOfferReadyAt: true,
} as const;

export async function withHome<T extends Row>(db: Db, ws: T): Promise<T> {
  if (!ws.parentWorkspaceId) return ws;
  return overlayHome(ws, await db.adsWorkspace.findUnique({ where: { id: ws.parentWorkspaceId }, select: HOME_SELECT }));
}

/** withHome for rows that carry `workspace` (mandates, connections...), with one query for all homes. */
export async function withHomes<R extends { workspace: Row }>(db: Db, rows: R[]): Promise<R[]> {
  const ids = [...new Set(rows.map((r) => r.workspace.parentWorkspaceId).filter((x): x is string => !!x))];
  if (!ids.length) return rows;
  const homes = new Map(((await db.adsWorkspace.findMany!({ where: { id: { in: ids } }, select: HOME_SELECT })) as { id: string }[]).map((h) => [h.id, h]));
  return rows.map((r) => (r.workspace.parentWorkspaceId ? { ...r, workspace: overlayHome(r.workspace, homes.get(r.workspace.parentWorkspaceId)) } : r));
}

/** `ids` plus every client workspace they pay for. */
export async function withClients(db: Db, ids: string[]): Promise<string[]> {
  if (!ids.length) return ids;
  const kids = (await db.adsWorkspace.findMany!({ where: { parentWorkspaceId: { in: ids } }, select: { id: true } })) as { id: string }[];
  return [...new Set([...ids, ...kids.map((k) => k.id)])];
}

/** Pure: may this home workspace add clients? A live Agency plan, or the per-workspace flag on any live plan. */
export function canAddClients(home: { adsPlan: string; subscriptionStatus: string; suspendedAt?: Date | null }, flagOn: boolean): boolean {
  return isPaidWorkspace(home) && (flagOn || (CLIENT_PLANS as readonly string[]).includes(home.adsPlan));
}
export const clientLimit = (plan: string): number => getPlan(plan)?.unlimitedBrands ?? CLIENT_WORKSPACE_LIMIT;
