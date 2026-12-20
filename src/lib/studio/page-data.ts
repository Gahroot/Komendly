// Server data for the Studio pages (rail + account).
import type { AdsWorkspace, User } from "@prisma/client";
import { captainOnForUser, isVideoChat } from "@/lib/captain/server";
import { prisma } from "@/lib/prisma";
import { sessionSummary, studioAccountFor } from "./server";

export async function railData(workspace: AdsWorkspace) {
  const [sessions, account] = await Promise.all([
    prisma.studioSession.findMany({ where: { workspaceId: workspace.id, archivedAt: null }, orderBy: { lastActivityAt: "desc" }, take: 60 }),
    studioAccountFor(workspace),
  ]);
  return { sessions: sessions.map(sessionSummary), account };
}

/**
 * Captain Ozzy in the Studio: the workspace owner only, with Captain on for them (everyone, or admins during the canary).
 * A video chat (sessionId with video work) keeps the video Studio exactly as before. Off = the video Studio exactly as before.
 */
export async function captainEnabled(user: Pick<User, "id"> & { isAdmin?: boolean }, workspace: AdsWorkspace, sessionId?: string): Promise<boolean> {
  if (user.id !== workspace.ownerId || workspace.suspendedAt) return false;
  const flag = async (key: string) => (await prisma.adsFeatureFlag.findUnique({ where: { key }, select: { enabled: true } }))?.enabled === true;
  if (!(await captainOnForUser(user, flag))) return false;
  if (sessionId && (await isVideoChat(sessionId).catch(() => true))) return false;
  return true;
}
