import type { Metadata } from "next";
import { shopifyBillingFor } from "@/lib/shopify/billing-mode";
import { redirect } from "next/navigation";
import { NextStepBanner } from "@/components/ads/next-step-banner";
import { nextStepFor } from "@/lib/customer-intel/state-server";
import { AdsNav } from "@/components/ads/ads-nav";
import { CheckoutReturnTracker } from "@/components/analytics/checkout-return-tracker";
import { CheckoutPending } from "@/components/ads/team/checkout-pending";
import { LiveTracker } from "@/components/ads/team/live-tracker";
import { TeamApp } from "@/components/ads/team/team-app";
import { TeamOffer, type TeamOfferProps } from "@/components/ads/team/team-offer";
import { TeamPaused, teamPageView } from "@/components/ads/team/team-paused";
import { getCurrentUser } from "@/lib/auth";
import { AUTOPILOT_LAUNCH, AUTOPILOT_REGULAR_PRICE_CENTS, getPlan, offerCouponId, priceIdFor } from "@/lib/ads/billing-config";
import { autopilotOffer } from "@/lib/ads/offer-value";
import { formatCents } from "@/lib/ads/billing-format";
import { isPaidWorkspace } from "@/lib/ads/billing-gates";
import { isBillingConfigured } from "@/lib/ads/billing-stripe";
import { loadCheckoutPixel } from "@/lib/ads/checkout-pixel";
import { syncAdsCheckout } from "@/lib/ads/billing-sync";
import { foundingSpotsLeft } from "@/lib/ads/founding-spots";
import { prisma } from "@/lib/prisma";
import { getAutopilotLaunchState } from "@/lib/ads/autopilot-launch";
import { loadTeamStatus, requireTeamAccess } from "@/lib/ads/team/server";
import { loadOzzyWatch } from "@/lib/ads/team/watch-server";
import { showsLeadUi, watchesOwnerCampaigns } from "@/lib/ads/team/watch";
import { OzzyWatchPage } from "@/components/ads/team/ozzy-watch";

export const metadata: Metadata = { title: { absolute: "Your marketing team" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ checkout?: string; session_id?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect(`/ads/login?next=${encodeURIComponent("/ads/team")}`);
  if (await shopifyBillingFor({ userId: user.id })) redirect("/ads/billing");
  const { checkout, session_id } = await searchParams;
  let access = await requireTeamAccess();
  // Fulfil the session here too (idempotent with the webhook) so the hire shows without waiting for Stripe.
  if (checkout === "success" && (await syncAdsCheckout(session_id, access.workspace.parentWorkspaceId ?? access.workspace.id)) === "fulfilled") access = await requireTeamAccess();
  const ws = access.workspace;
  const status = await loadTeamStatus(access);
  // Growth Autopilot paused for new buyers (AUTOPILOT_ON_SALE false): nothing to sell here before a hire. Customers with
  // a team (Autopilot, Agency) keep their page; everyone else sees ONE plain card with the do-it-yourself alternative.
  // A mandate Ozzy created in chat with no lead campaign (turn-on approval / sales launch): whatever the plan, the owner sees
  // which campaigns the team watches and can stop it (an Ad Department owner gets only that panel, not the team sales page).
  const noLead = !!status.mandate && !showsLeadUi(status.mandate);
  const watch = noLead ? await loadOzzyWatch(ws.id) : null;
  const view = teamPageView({ hired: status.hired, checkoutSuccess: checkout === "success", watching: !!watch && watchesOwnerCampaigns(status.mandate) });
  if (view === "watch" && watch) {
    return (
      <div className="min-h-screen bg-background text-foreground">
        <AdsNav signedIn />
        <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6"><OzzyWatchPage watch={watch} isOwner={status.isOwner} feed={status.feed} /></main>
      </div>
    );
  }
  if (view === "paused") {
    return (
      <div className="min-h-screen bg-background text-foreground">
        <AdsNav signedIn />
        <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6"><TeamPaused onPaidPlan={isPaidWorkspace(ws)} /></main>
      </div>
    );
  }
  const nextStep = await nextStepFor(ws); // null unless sys_simplicity is on

  let offer: TeamOfferProps | null = null;
  if (view === "offer") {
    // Pre-hire: sell Growth Autopilot (the team). Ad Department (DIY) members switch in the billing portal.
    const plan = getPlan("autopilot");
    const paid = isPaidWorkspace(ws);
    const configured = isBillingConfigured() && !!plan && !!priceIdFor(plan);
    const spotsLeft = await foundingSpotsLeft(prisma);
    // Same rule as the offer API: the $97 month needs its coupon, else checkout refuses it.
    const launch = configured && spotsLeft > 0 && Boolean(offerCouponId(AUTOPILOT_LAUNCH)) ? (await getAutopilotLaunchState(ws.id)).open : false;
    // The button charges what the card shows: $97 only through the autopilot_launch offer (the coupon is applied for kind "offer").
    const live = autopilotOffer(launch);
    offer = {
      launch,
      priceLabel: formatCents(plan?.priceCents ?? 0),
      todayLabel: formatCents(live.todayCents),
      regularPriceLabel: formatCents(AUTOPILOT_REGULAR_PRICE_CENTS),
      spotsFull: spotsLeft <= 0,
      checkout: !configured ? null : live.body,
      switchInPortal: paid && !!ws.stripeCustomerId,
      blockedReason: ws.suspendedAt ? "This account is on hold. Write to nolan@komendly.com." : !status.isOwner ? "Ask the account owner to hire the team." : null,
    };
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        {checkout === "success" && <CheckoutReturnTracker outcome="success" pixel={await loadCheckoutPixel(session_id, ws.id)} />}
        {nextStep && <NextStepBanner action={nextStep} />}
        {status.hired && !noLead && <LiveTracker workspaceId={ws.id} />}
        {status.hired ? <TeamApp initial={status} watch={watch} /> : checkout === "success" ? <CheckoutPending /> : offer && <TeamOffer {...offer} />}
      </main>
    </div>
  );
}
