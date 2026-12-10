// Owner-authorization requests are MarketingAction rows (no new table). This file only needs Prisma + the pure rules, so the
// team server can call resolveAuthRequests without importing the whole workspace view (no import cycle).
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { AUTH_REQUEST_KIND, AUTH_RESOLVED_KIND, derivePendingRequests, type ActionRow, type AuthRequest, type AuthRequestKind } from "./workspace";

type Db = PrismaClient;

export async function actionRows(workspaceId: string, db: Db = prisma): Promise<ActionRow[]> {
  const rows = await db.marketingAction.findMany({ where: { workspaceId, kind: { in: [AUTH_REQUEST_KIND, AUTH_RESOLVED_KIND] } }, orderBy: { createdAt: "desc" }, take: 100 });
  return rows.map((r) => ({ id: r.id, kind: r.kind, role: r.role, summary: r.summary, outcome: r.outcome, evidence: r.evidence, createdAt: r.createdAt }));
}

export async function pendingAuthRequests(workspaceId: string, now = new Date(), db: Db = prisma): Promise<AuthRequest[]> {
  return derivePendingRequests(await actionRows(workspaceId, db), now);
}

/** Called when the owner acts on the web (authorizes, changes the limit, resumes) or dismisses: closes matching open requests. Never throws. */
export async function resolveAuthRequests(workspaceId: string, userId: string, resolution: "approved" | "dismissed", opts: { kinds?: AuthRequestKind[]; id?: string } = {}, db: Db = prisma): Promise<number> {
  try {
    const open = await pendingAuthRequests(workspaceId, new Date(), db);
    const targets = open.filter((r) => (opts.id ? r.id === opts.id : (opts.kinds ?? []).includes(r.requestKind)));
    for (const t of targets) {
      await db.marketingAction.create({
        data: { workspaceId, role: "director", kind: AUTH_RESOLVED_KIND, summary: resolution === "approved" ? "You acted on an assistant's request." : "You dismissed an assistant's request.", dedupeKey: `authres:${t.id}`, evidence: { decisionId: t.id, resolution, byUserId: userId } },
      }).catch(() => undefined);
    }
    return targets.length;
  } catch (e) {
    console.error("[growth-workspace] resolve failed", e);
    return 0;
  }
}
