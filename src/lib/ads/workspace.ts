import type { AdsWorkspace, User } from "@prisma/client";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { currentAgent } from "@/lib/agent-keys/context";
import { prisma } from "@/lib/prisma";
import { ACTIVE_WORKSPACE_COOKIE, overlayHome, withHome } from "./client-workspaces";

/** Expected, user-facing API failure. Routes turn it into JSON via `adsErrorResponse`. */
export class AdsHttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export function adsErrorResponse(error: unknown): NextResponse {
  if (error instanceof AdsHttpError) {
    return NextResponse.json({ error: error.message, code: error.code, ...error.extra }, { status: error.status });
  }
  console.error("[ads] unexpected error", error);
  return NextResponse.json({ error: "Something went wrong. Please try again.", code: "internal" }, { status: 500 });
}

/** Signed-in user or 401. */
export async function requireUser(): Promise<User> {
  const user = await getCurrentUser();
  if (!user) throw new AdsHttpError(401, "unauthenticated", "Please sign in to continue.");
  return user;
}

function workspaceNameFor(user: User): string {
  return user.name ? `${user.name}'s workspace` : user.email.split("@")[0] ?? "My workspace";
}

/**
 * The workspace this person is working in: the client they picked in the switcher, else their home workspace. A client comes with its
 * home's plan and credits filled in (client-workspaces.ts). Billing, sign-up, referrals and gifts use getHomeWorkspace instead.
 */
export async function getOrCreateWorkspace(user: User): Promise<AdsWorkspace> {
  const { boundWorkspaceId } = await import("@/lib/agent-keys/binding");
  const bound = await boundWorkspaceId();
  if (bound) {
    const ws = (await requireBoundWorkspace(user, bound)).workspace;
    return withHome(prisma, ws);
  }
  const home = await primaryWorkspaceFor(user, null);
  const picked = await pickedWorkspaceId();
  if (!picked || picked === home.id) return home;
  const member = await prisma.adsWorkspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: picked, userId: user.id } }, include: { workspace: true } });
  // Only a client of THIS home: a stale cookie, someone else's id or an unrelated workspace falls back to home.
  return member?.workspace.parentWorkspaceId === home.id ? overlayHome(member.workspace, home) : home;
}

/** The workspace that holds the plan and the credits, whichever client is open. */
export async function getHomeWorkspace(user: User): Promise<AdsWorkspace> {
  const ws = await primaryWorkspace(user);
  return ws.parentWorkspaceId ? (await requireBoundWorkspace(user, ws.parentWorkspaceId)).workspace : ws;
}

async function pickedWorkspaceId(): Promise<string | null> {
  try {
    return (await cookies()).get(ACTIVE_WORKSPACE_COOKIE)?.value ?? null;
  } catch {
    return null; // outside a request (cron, scripts)
  }
}

/** The bound workspace of a key/grant, else the user's oldest non-client workspace; created (with owner membership) on first use. */
async function primaryWorkspace(user: User): Promise<AdsWorkspace> {
  const { boundWorkspaceId } = await import("@/lib/agent-keys/binding");
  return primaryWorkspaceFor(user, await boundWorkspaceId());
}

async function primaryWorkspaceFor(user: User, bound: string | null): Promise<AdsWorkspace> {
  // A connected assistant / API key is bound to ONE workspace (AgentApiKey / OAuthGrant .workspaceId): use that one,
  // never "the user's oldest", and fail closed if the user isn't a member of it. Web sessions are unchanged.
  if (bound) return (await requireBoundWorkspace(user, bound)).workspace;
  const agent = currentAgent();
  if (agent?.workspaceId && agent.user.id === user.id) return (await requireBoundWorkspace(user, agent.workspaceId)).workspace;
  const membership = await prisma.adsWorkspaceMember.findFirst({
    where: { userId: user.id, workspace: { parentWorkspaceId: null } },
    orderBy: { createdAt: "asc" },
    include: { workspace: true },
  });
  if (membership) return membership.workspace;
  return prisma.$transaction(async (tx) => {
    const again = await tx.adsWorkspaceMember.findFirst({ where: { userId: user.id, workspace: { parentWorkspaceId: null } }, include: { workspace: true } });
    if (again) return again.workspace;
    return tx.adsWorkspace.create({
      data: {
        name: workspaceNameFor(user),
        ownerId: user.id,
        members: { create: { userId: user.id, role: "owner" } },
      },
    });
  });
}

/** The workspace a key/grant is bound to, with the user's role: 403 `workspace_forbidden` unless they're still a member (fails closed). */
export async function requireBoundWorkspace(user: Pick<User, "id">, workspaceId: string): Promise<{ workspace: AdsWorkspace; role: string }> {
  const member = await prisma.adsWorkspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId: user.id } }, include: { workspace: true } });
  if (!member) throw new AdsHttpError(403, "workspace_forbidden", "This API key or connection isn't allowed to use that workspace anymore. Create a new key or reconnect in Komendly.");
  return { workspace: member.workspace, role: member.role };
}

export interface WorkspaceAccess {
  user: User;
  workspace: AdsWorkspace;
  role: string;
}

/**
 * Multi-tenant guard: resolves the workspace from a run, brand profile, ad asset or
 * workspace id (never trusting the client) and asserts the signed-in user is a member.
 * Unknown and foreign resources both yield 404 so ids can't be probed.
 */
export async function requireWorkspaceMember(
  target: { runId: string } | { workspaceId: string } | { brandProfileId: string } | { assetId: string },
): Promise<WorkspaceAccess> {
  const user = await requireUser();
  let workspaceId: string | null = null;
  if ("workspaceId" in target) workspaceId = target.workspaceId;
  else if ("runId" in target) {
    workspaceId = (await prisma.adRun.findUnique({ where: { id: target.runId }, select: { workspaceId: true } }))?.workspaceId ?? null;
  } else if ("brandProfileId" in target) {
    workspaceId =
      (await prisma.brandProfile.findUnique({ where: { id: target.brandProfileId }, select: { workspaceId: true } }))?.workspaceId ?? null;
  } else {
    const asset = await prisma.adAsset.findUnique({ where: { id: target.assetId }, select: { ad: { select: { workspaceId: true } } } });
    workspaceId = asset?.ad.workspaceId ?? null;
  }
  if (!workspaceId) throw new AdsHttpError(404, "not_found", "Not found.");
  const member = await prisma.adsWorkspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: user.id } },
    include: { workspace: true },
  });
  if (!member) throw new AdsHttpError(404, "not_found", "Not found.");
  return { user, workspace: await withHome(prisma, member.workspace), role: member.role };
}

export { isPaidWorkspace } from "./billing-gates";
