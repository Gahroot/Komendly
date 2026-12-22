// Prisma read for the /ads/team watch panel (./watch.ts). Server only; called by the page (signed-in, cookie session).
import type { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { CAPTAIN_DAILY_MAX_EVENT, foldCaptainMaxima, isSalesOnlyMandate } from "./captain-max";
import { buildWatchView, type OzzyWatchView } from "./watch";

/** Null unless the workspace's mandate is a no-lead (Ozzy-created) one. */
export async function loadOzzyWatch(workspaceId: string, db: PrismaClient = prisma, now = new Date()): Promise<OzzyWatchView | null> {
  const mandate = await db.marketingMandate.findUnique({ where: { workspaceId } });
  if (!mandate || !isSalesOnlyMandate(mandate)) return null;
  const [delegations, maxRows] = await Promise.all([
    db.marketingDelegation.findMany({ where: { workspaceId, status: { in: ["active", "revoking"] } }, orderBy: { consentedAt: "asc" }, take: 50 }),
    // Same read as the Captain approve path and the engine: newest record per campaign wins.
    db.adsEvent.findMany({ where: { workspaceId, name: CAPTAIN_DAILY_MAX_EVENT }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 200, select: { props: true } }),
  ]);
  return buildWatchView({ mandate, delegations, maxima: foldCaptainMaxima(maxRows.map((r) => r.props), mandate.adAccountId, mandate.currency), now });
}
