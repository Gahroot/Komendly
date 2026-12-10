// What every Running ads page needs before it renders: who is looking, whether they may, and the little numbers on the tabs and sidebar.
// A failure while counting means 0, never a broken page.
import type { AdsWorkspace, User } from "@prisma/client";
import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { metaAccess } from "@/lib/ads/meta/access";
import { shopifyBillingFor } from "@/lib/shopify/billing-mode";
import { getOrCreateWorkspace } from "@/lib/ads/workspace";
import { countApprovals } from "./approvals-server";
import { countNewLeads } from "./leads-server";
import { loadOurCampaigns } from "./db";
import type { RunningAccess } from "./server";

export interface ShellCounts { approvals: number; newLeads: number }

export async function loadShellCounts(workspaceId: string): Promise<ShellCounts> {
  const [approvals, newLeads] = await Promise.all([countApprovals(workspaceId), countNewLeads(workspaceId)]);
  return { approvals, newLeads };
}

export interface RunningPageContext {
  user: User;
  workspace: AdsWorkspace;
  access: RunningAccess;
  plan: "ok" | "upgrade";
  counts: ShellCounts;
  /** Facebook is definitely not connected although ads were published. (Expired tokens show up on the pages that read Facebook.) */
  reconnect: boolean;
}

/** The gate for every /ads/running/* page: signed in, not billed by Shopify, feature on (404 when it isn't), plan checked in the DB. */
export async function loadRunningPage(path: string): Promise<RunningPageContext> {
  const user = await getCurrentUser();
  if (!user) redirect(`/ads/login?next=${encodeURIComponent(path)}`);
  if (await shopifyBillingFor({ userId: user.id })) redirect("/ads/billing");
  const workspace = await getOrCreateWorkspace(user);
  const plan = await metaAccess(workspace);
  if (plan === "disabled") notFound();
  const member = await prisma.adsWorkspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: workspace.id, userId: user.id } }, select: { role: true } });
  const access: RunningAccess = { userId: user.id, workspace, role: member?.role ?? (workspace.ownerId === user.id ? "owner" : "member") };
  if (plan === "upgrade") return { user, workspace, access, plan, counts: { approvals: 0, newLeads: 0 }, reconnect: false };
  const [counts, conn, ours] = await Promise.all([loadShellCounts(workspace.id), prisma.metaConnection.findUnique({ where: { workspaceId: workspace.id }, select: { id: true } }), loadOurCampaigns(workspace.id).catch(() => [])]);
  return { user, workspace, access, plan, counts, reconnect: !conn && ours.length > 0 };
}
