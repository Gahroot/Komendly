import { redirect } from "next/navigation";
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
import { HubShell } from "@/components/hub/hub-shell";
import { fraunces } from "@/components/studio/fonts";
import { StudioBackdrop } from "@/components/studio/studio-backdrop";
import { StudioRoot } from "@/components/studio/studio-spell";
import { ShopifyBillingScope } from "@/components/shopify/scope";
import "@/components/studio/studio.css";

export const dynamic = "force-dynamic";

/** The Ozzy hub: every signed-in user gets it. Testimonial creation is gated per page (TestimonialGate). */
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const ws = await getOrCreateWorkspace(user);
  const wallet = walletView(user, ws);
  const billingHref = billingHomeHref({ paidOzzyPlan: isPaidOzzyPlan(ws), legacyTestimonialPlan: isLegacyTestimonialPlan(user), testimonialMinutes: user.bonusMinutes });
  // Ads customers get a shorter menu (no testimonial or agent pages); anyone unsure keeps the full one.
  const adsOnly = isAdsOnly(await getCustomerKind(user, ws));
  const runningAds = isPaidWorkspace(ws);
  const teamAds = hasTeam(ws);
  const counts = runningAds ? await loadShellCounts(ws.id) : null;
  return (
    <StudioRoot className={`${fraunces.variable} studio-app relative isolate min-h-screen`}>
      <StudioBackdrop />
      <ShopifyBillingScope><WorkspaceProvider view={await workspaceView(user)}><HubShell wallet={wallet} billingHref={billingHref} adsOnly={adsOnly} runningAds={runningAds} runningBadge={counts ? counts.approvals + counts.newLeads : 0} teamAds={teamAds} homeHref={adsOnly ? ADS_HOME : "/dashboard"}>{children}</HubShell></WorkspaceProvider></ShopifyBillingScope>
    </StudioRoot>
  );
}
