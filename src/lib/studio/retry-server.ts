// "Make it again" for the Monday video: the message is rebuilt from today's data (brand, owner's focus, latest uploads, the
// calendar). The stored message names the date it was made ("Coming up: Cyber Monday today"), so it is never resent.
// The engine rebuilds it again when the job starts (engine/src/jobs/autopilot-retry.ts), adding the evidence-based focus.
import { prisma } from "@/lib/prisma";
import { AUTOPILOT_VIDEO_UPLOADS, autopilotSettings, autopilotVideoPrompt, upcomingMoments } from "@/lib/ads/autopilot";

export async function freshAutopilotMessage(workspaceId: string, now: Date): Promise<{ content: string } | null> {
  const [bp, ap, uploads] = await Promise.all([
    prisma.brandProfile.findFirst({ where: { workspaceId }, orderBy: { updatedAt: "desc" }, select: { name: true } }),
    prisma.adsAutopilot.findUnique({ where: { workspaceId } }),
    prisma.studioUpload.count({ where: { workspaceId, status: { in: ["uploaded", "ready"] }, OR: [{ mime: { startsWith: "image/" } }, { mime: { startsWith: "video/" } }] } }),
  ]);
  if (!bp) return null;
  const s = autopilotSettings(ap);
  return { content: autopilotVideoPrompt({ focus: s.focus, brandName: bp.name, moments: upcomingMoments(now, s.timezone), uploads: Math.min(uploads, AUTOPILOT_VIDEO_UPLOADS) }) };
}
