// Client workspaces, server side: the switcher's list, add, rename and open. Rules live in client-workspaces.ts.
import type { AdsWorkspace, User } from "@prisma/client";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { CAPTAIN_MEMORY_EVENT, captainMemoryFactSchema, siteDomain } from "@/lib/captain/contracts";
import { ensureBrandRefresh } from "./brand-refresh-server";
import { ACTIVE_WORKSPACE_COOKIE, canAddClients, clientLimit, clientWorkspacesFlag } from "./client-workspaces";
import { assertSafeTargetUrl } from "./abuse";
import { AdsHttpError, getHomeWorkspace, getOrCreateWorkspace } from "./workspace";

export interface WorkspaceOption { id: string; name: string; site: string | null }
/** What the switcher needs. `options` = the home workspace first, then clients in the order they were added. */
export interface WorkspaceView { activeId: string; homeId: string; options: WorkspaceOption[]; canAdd: boolean; limit: number }

const SITE_KEY = "owner_website";

async function sites(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await prisma.$queryRaw<{ workspaceId: string | null; props: unknown }[]>`
    SELECT DISTINCT ON ("workspaceId") "workspaceId", props
    FROM "AdsEvent"
    WHERE "workspaceId" = ANY(${ids}) AND name = ${CAPTAIN_MEMORY_EVENT} AND props->>'key' = ${SITE_KEY}
    ORDER BY "workspaceId", "createdAt" DESC`;
  const out = new Map<string, string>();
  for (const r of rows) {
    if (!r.workspaceId) continue;
    const f = captainMemoryFactSchema.safeParse(r.props);
    const site = f.success && !f.data.deleted ? siteDomain(f.data.value) : null;
    if (site) out.set(r.workspaceId, site);
  }
  return out;
}

async function addable(home: AdsWorkspace, userId: string): Promise<boolean> {
  if (home.ownerId !== userId) return false;
  const flag = await prisma.adsFeatureFlag.findUnique({ where: { key: clientWorkspacesFlag(home.id) }, select: { enabled: true } });
  return canAddClients(home, flag?.enabled === true);
}

/** Null when this person has one workspace and can't add clients: they see no switcher at all. Never throws into a page. */
export async function workspaceView(user: User): Promise<WorkspaceView | null> {
  try {
    const [home, active] = await Promise.all([getHomeWorkspace(user), getOrCreateWorkspace(user)]);
    const [clients, canAdd] = await Promise.all([
      prisma.adsWorkspace.findMany({ where: { parentWorkspaceId: home.id, members: { some: { userId: user.id } } }, orderBy: { createdAt: "asc" }, select: { id: true, name: true } }),
      addable(home, user.id),
    ]);
    if (!clients.length && !canAdd) return null;
    const rows = [{ id: home.id, name: home.name }, ...clients];
    const site = await sites(rows.map((r) => r.id));
    return { activeId: active.id, homeId: home.id, options: rows.map((r) => ({ ...r, site: site.get(r.id) ?? null })), canAdd, limit: clientLimit(home.adsPlan) };
  } catch (error) {
    console.error("[workspaces] switcher not loaded", error);
    return null;
  }
}

/** The home or one of its clients this person belongs to, else 404. */
async function requireFamily(user: User, id: string): Promise<{ home: AdsWorkspace; id: string }> {
  const home = await getHomeWorkspace(user);
  if (id === home.id) return { home, id };
  const ws = await prisma.adsWorkspace.findFirst({ where: { id, parentWorkspaceId: home.id, members: { some: { userId: user.id } } }, select: { id: true } });
  if (!ws) throw new AdsHttpError(404, "not_found", "We couldn't find that client.");
  return { home, id: ws.id };
}

export async function openWorkspace(user: User, id: string): Promise<void> {
  const { home } = await requireFamily(user, id);
  const jar = await cookies();
  if (id === home.id) jar.delete(ACTIVE_WORKSPACE_COOKIE);
  else jar.set(ACTIVE_WORKSPACE_COOKIE, id, { path: "/", sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 365 * 86_400 });
}

/** A page of another client (an old link, an email): the address that opens that client first. Null when it is already open. */
export async function openFirstPath(user: User, ws: Pick<AdsWorkspace, "id" | "parentWorkspaceId">, next: string): Promise<string | null> {
  const active = await getOrCreateWorkspace(user);
  if (active.id === ws.id) return null;
  const home = await getHomeWorkspace(user);
  if (ws.id !== home.id && ws.parentWorkspaceId !== home.id) return null;
  return `/api/ads/workspaces/open?${new URLSearchParams({ id: ws.id, next })}`;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export async function addClient(user: User, input: { name: string; website?: string | null }): Promise<{ id: string }> {
  const home = await getHomeWorkspace(user);
  if (!(await addable(home, user.id))) throw new AdsHttpError(402, "needs_plan", "Client workspaces come with the Agency plan.");
  const name = input.name.trim();
  const typed = input.website?.trim();
  const domain = typed ? siteDomain(typed) : null;
  if (typed && !domain) throw new AdsHttpError(400, "bad_website", "That website doesn't look right. Type it like easefolio.com.");
  if (domain) await assertSafeTargetUrl(`https://${domain}`).catch(() => { throw new AdsHttpError(400, "bad_website", "We couldn't find that website. Check the spelling, or leave it empty for now."); });
  const limit = clientLimit(home.adsPlan);
  const { id, brand } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`client-workspaces:${home.id}`}))`;
    const existing = await tx.adsWorkspace.findMany({ where: { parentWorkspaceId: home.id }, select: { name: true } });
    if (existing.length >= limit) throw new AdsHttpError(409, "client_limit", `Your plan covers ${limit} clients.`);
    if ([home, ...existing].some((w) => sameName(w.name, name))) throw new AdsHttpError(409, "name_taken", `You already have "${name}". Pick another name.`);
    const ws = await tx.adsWorkspace.create({ data: { name, ownerId: user.id, parentWorkspaceId: home.id, studioFreeVideos: 0, members: { create: { userId: user.id, role: "owner" } } }, select: { id: true } });
    if (!domain) return { id: ws.id, brand: null };
    // Ozzy treats this as the business's own website from the first message.
    const fact = captainMemoryFactSchema.parse({ key: SITE_KEY, value: `https://${domain}`, kind: "website", source: "owner", sessionId: null, deleted: false, at: new Date().toISOString() });
    await tx.adsEvent.create({ data: { workspaceId: ws.id, userId: user.id, name: CAPTAIN_MEMORY_EVENT, props: fact } });
    const b = await tx.brandProfile.create({ data: { workspaceId: ws.id, domain, url: `https://${domain}`, name }, select: { id: true, workspaceId: true } });
    return { id: ws.id, brand: b };
  });
  // Read the site now so the first chat already knows what they sell. The client exists either way.
  if (brand) await ensureBrandRefresh({ brand, userId: user.id }).catch((e: unknown) => console.error("[workspaces] site not queued", id, e));
  await openWorkspace(user, id);
  return { id };
}

export async function renameWorkspace(user: User, id: string, name: string): Promise<void> {
  const { home } = await requireFamily(user, id);
  if (home.ownerId !== user.id) throw new AdsHttpError(403, "owner_only", "Only the account owner can rename this.");
  const others = await prisma.adsWorkspace.findMany({ where: { id: { not: id }, OR: [{ id: home.id }, { parentWorkspaceId: home.id }] }, select: { name: true } });
  if (others.some((w) => sameName(w.name, name))) throw new AdsHttpError(409, "name_taken", `You already have "${name.trim()}". Pick another name.`);
  await prisma.adsWorkspace.update({ where: { id }, data: { name: name.trim() } });
}
