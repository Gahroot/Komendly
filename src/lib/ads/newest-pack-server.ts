// Newest finished pack of a workspace (server only). Used to point people at "how to post them" from pages that are not the pack.
import { prisma } from "@/lib/prisma";

/** Newest pack with ads ready to use (not a gift or nurture pack), or null. */
export async function newestFinishedRunId(workspaceId: string): Promise<string | null> {
  try {
    const run = await prisma.adRun.findFirst({
      where: { workspaceId, kind: { notIn: ["gift", "nurture"] }, status: { in: ["completed", "partial"] }, ads: { some: { status: "ready" } } },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    return run?.id ?? null;
  } catch {
    return null; // only a link on a thank-you page: never let it break the page or a form
  }
}
