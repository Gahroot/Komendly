// An account number is not proof of ownership: Komendly's manager link belongs to the Google Ads account, not to a workspace, so
// typing the number of an account that is already linked would hand it to whoever typed it.
import type { PrismaClient } from "@prisma/client";
import { AdsHttpError } from "@/lib/ads/workspace";

type Db = {
  googleAdsConnection: Pick<PrismaClient["googleAdsConnection"], "findFirst">;
  googlePublish: Pick<PrismaClient["googlePublish"], "findFirst">;
};

const taken = () => new AdsHttpError(409, "account_taken", "This Google Ads account is already linked to Komendly. To show it's yours, sign in with Google instead, or write to nolan@komendly.com.");

/** Another person's workspace already uses (or is waiting on) this account through Komendly's manager. Check before sending an invite. */
export async function refuseOtherWorkspaceAccount(db: Db, me: { id: string; ownerId: string }, customerId: string): Promise<void> {
  const other = await db.googleAdsConnection.findFirst({ where: { customerId, mode: "manager", workspaceId: { not: me.id }, workspace: { ownerId: { not: me.ownerId } } }, select: { id: true } });
  if (other) throw taken();
}

/** The link is already active: only a workspace that asked for it, or an owner who already uses it in another client or has made campaigns in it, may pick it up by number. */
export async function refuseUnprovenActiveLink(db: Db, me: { id: string; ownerId: string }, customerId: string, existing: { mode: string; customerId: string | null } | null): Promise<void> {
  if (existing?.mode === "manager" && existing.customerId === customerId) return;
  const mine = { customerId, workspace: { ownerId: me.ownerId } };
  if (await db.googleAdsConnection.findFirst({ where: { ...mine, mode: "manager", managerLinkStatus: "active" }, select: { id: true } })) return;
  const used = await db.googlePublish.findFirst({ where: { ...mine, status: "published" }, select: { id: true } });
  if (!used) throw taken();
}
