import type { ReactNode } from "react";
import { WorkspaceProvider } from "@/components/workspaces/workspace-context";
import { workspaceView } from "@/lib/ads/client-workspaces-server";
import { getCurrentUser } from "@/lib/auth";
import { hasTeam } from "@/lib/ads/billing-config";
import { getOrCreateWorkspace, isPaidWorkspace } from "@/lib/ads/workspace";
import { isLegacyTestimonialPlan, isPaidOzzyPlan, walletView } from "@/lib/hub/summary";
import { billingHomeHref } from "@/lib/ads/plan-checkout";
import { ADS_HOME, isAdsOnly } from "@/lib/hub/customer-kind";
import { getCustomerKind } from "@/lib/hub/customer-kind-server";
import { loadShellCounts } from "@/lib/ads/running/shell-server";
import { HubShell } from "./hub-shell";

/**
 * The one menu for the /ads/* pages: a signed-in person gets the sidebar (same as /dashboard); a visitor gets the page alone and
 * its own marketing top bar. Never throws: if the account can't be loaded the page renders without the sidebar.
 */
export async function SignedInShell({ children }: { children: ReactNode }) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) return <>{children}</>;
  const shell = await (async () => {
    const [ws, workspaces] = await Promise.all([getOrCreateWorkspace(user), workspaceView(user)]);
    const adsOnly = isAdsOnly(await getCustomerKind(user, ws));
    const billingHref = billingHomeHref({ paidOzzyPlan: isPaidOzzyPlan(ws), legacyTestimonialPlan: isLegacyTestimonialPlan(user), testimonialMinutes: user.bonusMinutes });
    const runningAds = isPaidWorkspace(ws);
    const teamAds = hasTeam(ws);
    const counts = runningAds ? await loadShellCounts(ws.id) : null;
    return { workspaces, wallet: walletView(user, ws), billingHref, adsOnly, runningAds, teamAds, runningBadge: counts ? counts.approvals + counts.newLeads : 0 };
  })().catch(() => null);
  if (!shell) return <>{children}</>;
  return (
    <WorkspaceProvider view={shell.workspaces}><HubShell scroll="page" wallet={shell.wallet} billingHref={shell.billingHref} adsOnly={shell.adsOnly} runningAds={shell.runningAds} runningBadge={shell.runningBadge} teamAds={shell.teamAds} homeHref={shell.adsOnly ? ADS_HOME : "/dashboard"}>
      {children}
    </HubShell></WorkspaceProvider>
  );
}
