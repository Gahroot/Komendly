import { Check, Clock, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdsNav } from "@/components/ads/ads-nav";
import { freeAdsBlock } from "@/lib/ads/lifecycle/free-ads";
import { ensureReferralCode } from "@/lib/ads/referrals";
import { FreeAdsCard } from "./_components/free-ads-card";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getCurrentUser } from "@/lib/auth";
import { ADS_GUARANTEE, AUTOPILOT_ON_SALE, AUTOPILOT_STACK, ADS_PLANS, ADS_TOPUPS, PLAN_PRICE_LOCK, PLAN_TERMS, LAUNCH_QUARTER, offerCouponId, offerFirstPaymentCents, ANNUAL_MONTHS, ANNUAL_MONTHS_PAID, annualPriceCents, annualPriceIdFor, getPlan, priceIdFor, UNLOCK_PACK, unlockPackCouponId, planDisplayName, type AdsPlanTier } from "@/lib/ads/billing-config";
import { UsageBar } from "@/components/ads/usage-bar";
import { canBuyUnlimitedWeek, EDITOR_PASS_REFUNDED_NOTE, UNLIMITED_WEEK, UNLIMITED_WEEK_LINE, unlimitedPassActive, usageMeter } from "@/lib/ads/billing-config";
import { EDIT_PASS_NOTE } from "@/lib/ads/edit-contract";
import { UnlockPackNext } from "@/components/ads/unlock-pack-offer";
import Link from "next/link";
import { formatCents, formatDate } from "@/lib/ads/billing-format";
import { isPaidWorkspace } from "@/lib/ads/billing-gates";
import { isBillingConfigured } from "@/lib/ads/billing-stripe";
import { getHomeWorkspace } from "@/lib/ads/workspace";
import { prisma } from "@/lib/prisma";
import { foundingSpotsLeft } from "@/lib/ads/founding-spots";
import { checkoutTerms, NO_GUARANTEE_LINE } from "@/lib/ads/public-offer";
import { expiringCredits } from "@/lib/ads/referrals";
import { activeBoosts } from "@/lib/ads/subsuccess/boost-server";
import { BOOST_NOTE } from "@/lib/ads/subsuccess/boost";
import { PROOF_REWARD_NOTE } from "@/lib/ads/proof-loop";
import { AutoCheckout, BillingActionButton } from "./_components/billing-action-button";
import { autoCheckoutPlan, autoCheckoutRequest, billingLaunchOffers, checkoutReturnMessage, checkoutReturnState, joinedRunHref, launchOfferTerms, signedOutBillingRedirect, type BillingLaunchOffer } from "@/lib/ads/plan-checkout";
import { getLaunchOfferState } from "@/lib/ads/launch-offer";
import { getAutopilotLaunchState } from "@/lib/ads/autopilot-launch";
import { LaunchOfferSlot } from "./_components/launch-offer-slot";
import { Button } from "@/components/ui/button";
import { formatCountdown } from "@/lib/ads/offer-value";
import { DEPT_GETS, planOneLine } from "@/lib/ads/pricing-copy";
import { PricingBeacon } from "@/components/analytics/pricing-beacon";
import { CheckoutReturnTracker } from "@/components/analytics/checkout-return-tracker";
import { loadCheckoutPixel } from "@/lib/ads/checkout-pixel";
import { syncAdsCheckout } from "@/lib/ads/billing-sync";
import { isStudioLaunchOfferOpen, STUDIO_LAUNCH_OFFER } from "@/lib/hub/money-model";
import { trackAdsEvent } from "@/lib/ads/events";
import { getSelfRefundEligibility } from "@/lib/ads/self-refund";
import { THREE_MONTHS_COPY, THREE_MONTHS_NOTE, THREE_MONTHS_PATH } from "@/lib/ads/three-months";
import { threeMonthsOpen, THREE_MONTHS_REVERSED_NOTE } from "@/lib/ads/three-months-server";
import { LaunchGuideCard } from "@/components/ads/launch-guide-card";
import { SelfRefundButton } from "./_components/self-refund-button";
import { CancelSaveButton } from "./_components/cancel-save-button";
import { cancelSaveOffer } from "@/lib/ads/cancel-save";
import { CheckoutPendingRefresh } from "@/components/ads/checkout-pending-refresh";
import { planCardView, shortDate } from "@/lib/ads/billing-view";
import { loadLiveSubscription, loadPayments, loadPurchaseState } from "@/lib/ads/billing-view-server";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/support";
import { shopifyBillingFor } from "@/lib/shopify/billing-mode";
import { ShopifyBillingPage } from "./_components/shopify-billing";

export const metadata: Metadata = { title: { absolute: "Plan & billing" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

const REASON_LABELS: Record<string, string> = {
  trial_grant: "Free trial",
  subscription_grant: "Monthly plan credits",
  topup: "Top-up",
  reserve: "Ads generated",
  release: "Refunded (failed ad)",
  refund: "Refund",
  admin_adjust: "Adjustment",
  expire: "Unused credits expired",
  referral_reward: "Referral reward (friend finished their free ads)",
  studio_charge: "Ozzy Studio video",
  offer_bonus: "Launch offer bonus",
};

export default async function AdsBillingPage({ searchParams }: { searchParams: Promise<{ checkout?: string; declined?: string; session_id?: string; billing?: string; offer?: string; bought?: string; plan?: string }> }) {
  const user = await getCurrentUser();
  const { checkout, declined, session_id, billing, offer, bought, plan: pickedPlan } = await searchParams;
  if (!user) redirect(signedOutBillingRedirect(pickedPlan, billing === "year"));
  const now = new Date();
  const yearly = billing === "year";
  // An installed Shopify store is billed by Shopify only: no Stripe plans, top-ups or portal here (App Store rule 1.2.1).
  const shopify = await shopifyBillingFor({ userId: user.id });
  if (shopify) return <ShopifyBillingPage ws={await getHomeWorkspace(user)} adminUrl={shopify.adminUrl} />;
  let ws = await getHomeWorkspace(user);
  // Fulfil the session here too (idempotent with the webhook): credits and plan show on first paint even if Stripe is late.
  // "Payment received" only when the sync really saw a paid session; else a plain pending/failed line.
  const sync = checkout === "success" ? await syncAdsCheckout(session_id, ws.id) : null;
  if (sync === "fulfilled") ws = await getHomeWorkspace(user);
  const returnState = sync ? checkoutReturnState(sync) : null;
  // Credit history: money rows (packs, plans, refunds, bonuses) are read apart from the per-ad rows, so a busy month of ads can't push a purchase off the list.
  const perAd: ("reserve" | "release")[] = ["reserve", "release"];
  const configured = isBillingConfigured();
  const paid = isPaidWorkspace(ws);
  const plan = getPlan(ws.adsPlan);
  const [moneyRows, adRows, payments, purchases, expiring, boosts, live, autopilotSpots, firstPaidEvent, paidAheadRow, paidAheadReversed] = await Promise.all([
    prisma.creditLedger.findMany({ where: { workspaceId: ws.id, reason: { notIn: perAd } }, orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.creditLedger.findMany({ where: { workspaceId: ws.id, reason: { in: perAd } }, orderBy: { createdAt: "desc" }, take: 30 }),
    loadPayments(ws.id),
    loadPurchaseState(ws.id, now),
    expiringCredits(ws.id, ws.creditBalance),
    activeBoosts(ws.id, now),
    // The card reads the subscription from Stripe (cancel_at_period_end is not stored); if Stripe is slow or down it shows the stored text.
    paid && ws.stripeSubscriptionId ? loadLiveSubscription(ws.stripeSubscriptionId) : Promise.resolve(null),
    // Growth Autopilot founding spots matter only while it is on sale (AUTOPILOT_ON_SALE); its card is hidden from new buyers otherwise.
    AUTOPILOT_ON_SALE ? foundingSpotsLeft(prisma) : Promise.resolve(0),
    paid ? prisma.adsEvent.findFirst({ where: { workspaceId: ws.id, name: "paid_converted" }, orderBy: { createdAt: "asc" }, select: { createdAt: true, props: true } }) : Promise.resolve(null),
    paid ? prisma.creditLedger.findFirst({ where: { workspaceId: ws.id, note: THREE_MONTHS_NOTE }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }) : Promise.resolve(null),
    paid ? prisma.creditLedger.findFirst({ where: { workspaceId: ws.id, note: THREE_MONTHS_REVERSED_NOTE }, select: { id: true } }) : Promise.resolve(null),
  ]);
  const ledger = [...moneyRows, ...adRows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const paidByRef = new Map(payments.flatMap((p) => (p.ledgerRef ? [[p.ledgerRef, p.amountCents] as const] : [])));
  const card = planCardView({ paid, planName: plan ? planDisplayName(plan) : null, subscriptionStatus: ws.subscriptionStatus, currentPeriodEnd: ws.currentPeriodEnd, canceledAt: ws.canceledAt, trialUsedAt: ws.trialUsedAt, live, now, ...purchases });
  const launchOpen = !paid && !ws.suspendedAt && isStudioLaunchOfferOpen(ws.studioOfferReadyAt, now);
  if (launchOpen && offer === STUDIO_LAUNCH_OFFER.key && !checkout) await trackAdsEvent("studio_offer_viewed", { workspaceId: ws.id, userId: user.id, props: { offer: STUDIO_LAUNCH_OFFER.key } });
  const launchEndsAt = ws.studioOfferReadyAt ? new Date(ws.studioOfferReadyAt.getTime() + STUDIO_LAUNCH_OFFER.windowHours * 3_600_000) : null;
  const leftMin = launchEndsAt ? Math.max(0, Math.floor((launchEndsAt.getTime() - now.getTime()) / 60_000)) : 0;
  const growth = getPlan(STUDIO_LAUNCH_OFFER.plan);
  const autopilotFull = autopilotSpots <= 0;
  const onDepartment = paid && Boolean(plan?.weeklyDrop);
  // Open launch offers ($97 first months) come first on billing, and first of all after a canceled Checkout.
  const [deptState, autoState] = !paid && !ws.suspendedAt && configured
    ? await Promise.all([getLaunchOfferState(ws.id, now), getAutopilotLaunchState(ws.id, now)])
    : [null, null];
  const launchOffers = deptState && autoState
    ? billingLaunchOffers({ department: deptState, autopilot: autoState, autopilotSpotsLeft: autopilotSpots, paid, suspended: false, configured, declined: checkout === "canceled" ? declined : null, buyable: (o) => Boolean(priceIdFor(o) && offerCouponId(o)) })
    : [];
  // Weekly-drop plan buyers: the engine starts this week's drop right after subscribing (weekly-drop.ts first_drop).
  const joined = returnState === "paid" && onDepartment;
  const passOn = unlimitedPassActive(ws, now);
  const passBuyable = canBuyUnlimitedWeek(ws) && Boolean(priceIdFor(UNLIMITED_WEEK));
  // The next 3 months for $397: still open for a day after joining, for anyone who skipped it or never saw it.
  const paidAhead = paidAheadRow && !paidAheadReversed ? paidAheadRow : null;
  const [joinedRun, threeMonths, refund] = await Promise.all([
    joined ? prisma.adRun.findFirst({ where: { workspaceId: ws.id, isTrial: false }, orderBy: { createdAt: "desc" }, select: { id: true, createdAt: true } }) : Promise.resolve(null),
    paid && configured && !checkout ? threeMonthsOpen(ws, now, { paid: firstPaidEvent, bought: Boolean(paidAheadRow) }).catch(() => false) : Promise.resolve(false),
    paid ? getSelfRefundEligibility(ws, user, now, null, { first: firstPaidEvent }) : Promise.resolve(null),
  ]);
  const joinedHref = joined ? joinedRunHref(joinedRun, new Date(now.getTime() - 3_600_000)) : null;
  // "Your pack is unlocked" only once Stripe confirmed the payment AND the unlock is on the account (not from ?bought= alone).
  const unlockNext = checkout === "success" && bought === UNLOCK_PACK.key && !paid && !ws.suspendedAt && returnState === "paid" && purchases.unlockedPack;
  const autoKey = autoCheckoutPlan({ plan: pickedPlan, paid, checkout, suspended: Boolean(ws.suspendedAt), configured });
  const autoPlan = autoKey ? getPlan(autoKey) : null;
  const planYearly = Boolean(yearly && autoPlan?.annualPriceEnv);
  const autoReady = autoPlan && (planYearly ? annualPriceIdFor(autoPlan) : priceIdFor(autoPlan)) ? autoPlan : null;
  // A plan picked on a pricing page opens the $97 first-month checkout when this workspace's first-month offer is open (never for yearly).
  const autoRequest = autoReady ? autoCheckoutRequest({ planKey: autoReady.key, yearly: planYearly, offers: launchOffers }) : null;
  const pickedOtherPlan = pickedPlan ? getPlan(pickedPlan) : null;

  const canManage = Boolean(ws.stripeCustomerId) && configured && (paid || Boolean(ws.stripeSubscriptionId));
  const switchNotice = Boolean(paid && pickedOtherPlan && pickedOtherPlan.key !== ws.adsPlan && canManage);
  // Cancel-save: monthly Ad Department / Agency subscribers (not annual, not already ending) are offered Starter before the portal.
  const saveOffer = cancelSaveOffer(ws, card.endingSoon ? null : (live?.interval ?? "month"));
  const deptPlan = getPlan(LAUNCH_QUARTER.plan)!;
  const deptOffer = yearly || paid ? undefined : launchOffers.find((o) => o.offer.plan === deptPlan.key);
  const otherOffers = paid ? [] : launchOffers.filter((o) => o.offer.plan !== deptPlan.key);
  // The Studio launch card only for the Studio deep link (?offer=studio_launch): it is then the one recommended plan.
  const studioCard = launchOpen && Boolean(growth) && Boolean(ws.studioOfferReadyAt) && offer === STUDIO_LAUNCH_OFFER.key && !yearly;
  const otherPlans = ADS_PLANS.filter((p) => !p.hiddenForNewBuyers && p.key !== deptPlan.key && !otherOffers.some((o) => o.offer.plan === p.key) && !(p.key === "autopilot" && (!AUTOPILOT_ON_SALE || autopilotFull)));
  const nextAdsLabel = "Make your next ads";

  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <PricingBeacon page="/ads/billing" />
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-8">
        <div className="space-y-1">
          <h1 className="text-3xl font-semibold tracking-tight">Plan & billing</h1>
          <p className="text-muted-foreground">Your plan, your credits and how to pay.</p>
        </div>

        {switchNotice && pickedOtherPlan && (
          <Notice tone="muted">You already have a plan on this workspace. Use Manage subscription below to switch to {planDisplayName(pickedOtherPlan)}.</Notice>
        )}
        {autoReady && autoRequest && <AutoCheckout request={autoRequest} planName={planDisplayName(autoReady)} firstMonth={autoRequest.kind === "offer" ? formatCents(offerFirstPaymentCents(LAUNCH_QUARTER)) : undefined} />}
        {(checkout === "success" || checkout === "canceled") && <CheckoutReturnTracker outcome={checkout} pixel={checkout === "success" ? await loadCheckoutPixel(session_id, ws.id) : null} />}
        {returnState && joined && joinedHref && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary bg-primary/10 p-4">
            <p className="font-medium">{checkoutReturnMessage(returnState, true)}</p>
            <Button asChild><Link href={joinedHref}>{joinedHref === "/ads/app" ? nextAdsLabel : "See this week's ads"}</Link></Button>
          </div>
        )}
        {returnState === "paid" && !joined && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary bg-primary/10 p-4 text-sm">
            <p className="font-medium">{checkoutReturnMessage(returnState, false, bought)}</p>
            {!unlockNext && <Button asChild><Link href="/ads/app">{nextAdsLabel}</Link></Button>}
          </div>
        )}
        {returnState && returnState !== "paid" && (sync === "unpaid" || sync === "failed"
          ? <CheckoutPendingRefresh message={checkoutReturnMessage(returnState, false, bought)} />
          : <Notice tone={returnState === "failed" ? "warn" : "muted"}>{checkoutReturnMessage(returnState, false, bought)}</Notice>)}
        {threeMonths && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary bg-primary/10 p-4">
            <p className="font-medium">Your next 3 months: {THREE_MONTHS_COPY.compare.charAt(0).toLowerCase() + THREE_MONTHS_COPY.compare.slice(1)}</p>
            <Button asChild><Link href={THREE_MONTHS_PATH}>See the offer</Link></Button>
          </div>
        )}
        {paidAhead && paid && <Notice tone="muted">You paid for 3 extra months on {formatDate(paidAhead.createdAt).slice(0, 10)}. They pay for the 3 renewals after your first month.</Notice>}
        {joined && <LaunchGuideCard defaultOpen />}
        {ws.subscriptionStatus === "past_due" && ws.stripeCustomerId && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--warning)]/40 bg-[var(--warning)]/10 p-4 text-sm">
            <p><span className="font-medium">Your last payment didn&apos;t go through.</span> Update your card to keep your plan.</p>
            <div className="w-full sm:w-auto"><BillingActionButton endpoint="/api/ads-billing/portal" label="Update your card" disabled={!configured} /></div>
          </div>
        )}
        {unlockNext && <UnlockPackNext couponReady={Boolean(unlockPackCouponId()) && !ws.stripeSubscriptionId} />}
        {returnState === "paid" && !unlockNext && <FreeAdsCard block={freeAdsBlock({ referralCode: await ensureReferralCode(ws, user).catch(() => null), paid: true })} />}
        {checkout === "canceled" && !paid && <Notice tone="muted">Checkout canceled. Nothing was charged. Your plan is below whenever you&apos;re ready.</Notice>}
        {!configured && <Notice tone="warn">Billing isn&apos;t configured yet, so plans can&apos;t be bought right now. Your free ads still work.</Notice>}
        {ws.suspendedAt && <Notice tone="warn">This workspace is suspended. <a className="underline underline-offset-4" href={SUPPORT_MAILTO}>Write to us at {SUPPORT_EMAIL}</a>.</Notice>}
        {offer === STUDIO_LAUNCH_OFFER.key && !launchOpen && <Notice tone="muted">{paid ? "You're already on a plan, so the Studio launch offer doesn't apply." : "The Studio launch offer has ended. The plans below are still here, with the same 30-day guarantee."}</Notice>}

        <Card data-section="current-plan">
          <CardHeader className="pb-2">
            <CardDescription>Your plan</CardDescription>
            <CardTitle className="flex flex-wrap items-center gap-2 text-2xl">
              {card.title}
              <Badge variant={paid || card.badge === "paid" ? "default" : "secondary"}>{card.badge}</Badge>
            </CardTitle>
            <p className="text-sm text-muted-foreground">{card.line}</p>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div>
              <p className="text-muted-foreground">{passOn ? "Your pass" : usageMeter(ws.adsPlan, ws.creditBalance) ? "Used this month" : "Credits left"}</p>
              {passOn && ws.unlimitedUntil ? <p className="text-xl font-semibold">Runs until {formatDate(ws.unlimitedUntil).slice(0, 10)}</p> : usageMeter(ws.adsPlan, ws.creditBalance) ? <UsageBar plan={ws.adsPlan} balance={ws.creditBalance} className="pt-1" /> : <p className="text-4xl font-semibold tabular-nums">{ws.creditBalance}</p>}
            </div>
            {boosts.map((b) => <p key={b.expiresAt.toISOString()} className="font-medium text-[var(--studio-gold,currentColor)]">Bonus boost: +{b.credits} credits, expires {b.expiresAt.toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: "UTC" })}</p>)}
            {expiring.map((e) => <p key={e.expiresAt} className="font-medium text-[var(--studio-gold,currentColor)]">{e.credits} referral credits expire {formatDate(new Date(e.expiresAt)).slice(0, 10)}</p>)}
            <p className="text-xs text-muted-foreground">One credit makes one ad. Animated ads and Studio videos use more. Credits from a pack never expire.</p>
            {canManage && (
              <div className="space-y-1 pt-1">
                <BillingActionButton endpoint="/api/ads-billing/portal" label="Manage subscription" variant={paid ? "default" : "outline"} />
                <p className="text-center text-xs text-muted-foreground">{card.endingSoon ? "Changed your mind? Tap Manage subscription to keep your plan. You can also change your card or see invoices." : "Change your card, see invoices or cancel."}</p>
              </div>
            )}
            {canManage && saveOffer && <CancelSaveButton toName={saveOffer.toName} toPriceLabel={formatCents(saveOffer.toPriceCents)} />}
            {refund?.ok && <SelfRefundButton amountLabel={formatCents(refund.amountCents)} endsLabel={formatDate(refund.endsAt).slice(0, 10)} />}
          </CardContent>
        </Card>

        {onDepartment && plan && (
          <Card>
            <CardHeader>
              <CardDescription>What you get</CardDescription>
              <CardTitle className="font-display text-xl">{plan.key === "autopilot" ? "Your team runs your Facebook and Instagram lead ads" : "Fresh ads every Monday, and a coach that tells you what's working"}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <ul className="space-y-2">{(plan.key === "autopilot" ? AUTOPILOT_STACK.map((i) => `${i.bonus ? "Bonus: " : ""}${i.label}: ${i.detail}`) : DEPT_GETS).map((line) => <li key={line} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-primary" />{line}</li>)}</ul>
              <p className="text-muted-foreground">{PLAN_TERMS} {PLAN_PRICE_LOCK}</p>
            </CardContent>
          </Card>
        )}
        {onDepartment && !joined && <LaunchGuideCard defaultOpen={false} />}

        {!paid && (
          <section className="space-y-4" aria-label="Choose a plan">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-semibold">Choose a plan</h2>
              <IntervalToggle yearly={yearly} />
            </div>
            {studioCard && growth && ws.studioOfferReadyAt ? (
              <Card className="glow-primary border-2 border-primary">
                <CardHeader>
                  <CardDescription>{STUDIO_LAUNCH_OFFER.name} · <span className="font-medium text-foreground tabular-nums">{Math.floor(leftMin / 60)}h {leftMin % 60}m left</span> · ends {launchEndsAt ? formatDate(launchEndsAt) : ""}</CardDescription>
                  <CardTitle className="font-display text-2xl">{STUDIO_LAUNCH_OFFER.headline}: {growth.name}, first month {formatCents(offerFirstPaymentCents(LAUNCH_QUARTER))} (then {formatCents(growth.priceCents)}/month)</CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2 text-sm">{STUDIO_LAUNCH_OFFER.stack.map((h) => <li key={h} className="flex items-center gap-2"><Check className="size-4 shrink-0 text-primary" />{h}</li>)}</ul>
                </CardContent>
                <CardFooter>
                  <BillingActionButton endpoint="/api/ads-billing/checkout" body={{ kind: "plan", key: growth.key, offer: STUDIO_LAUNCH_OFFER.key, placement: "studio_launch" }} label={`Start for ${formatCents(offerFirstPaymentCents(LAUNCH_QUARTER))}`} disabled={!configured || !priceIdFor(growth) || !offerCouponId(LAUNCH_QUARTER)} />
                </CardFooter>
              </Card>
            ) : (
              <RecommendedPlan plan={deptPlan} yearly={yearly} item={deptOffer} now={now} disabled={!configured || !(yearly ? annualPriceIdFor(deptPlan) : priceIdFor(deptPlan)) || Boolean(ws.suspendedAt)} />
            )}
            {otherOffers.map((o) => <LaunchOfferSlot key={o.offer.key} item={o} now={now} />)}
            <div className="space-y-3">
              <h3 className="text-sm font-medium text-muted-foreground">Other plans</h3>
              {otherPlans.map((p) => {
                const pYearly = yearly && Boolean(p.annualPriceEnv);
                const monthlyOnlyNote = yearly && !p.annualPriceEnv ? " Monthly only." : "";
                return (
                  <Card key={p.key}>
                    <CardContent className="flex flex-col gap-3 pt-6 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 space-y-1">
                        <p className="flex flex-wrap items-baseline gap-x-2"><span className="font-display text-lg font-medium">{planDisplayName(p)}</span><span className="font-semibold tabular-nums">{formatCents(pYearly ? annualPriceCents(p) : p.priceCents)}</span><span className="text-sm text-muted-foreground">{pYearly ? "/ year" : "/ month"}</span></p>
                        <p className="text-sm text-muted-foreground">{planOneLine(p)}{pYearly ? ` You save ${formatCents(p.priceCents * (ANNUAL_MONTHS - ANNUAL_MONTHS_PAID))}.` : monthlyOnlyNote}</p>
                        <p className="text-xs text-muted-foreground">{checkoutTerms(p, { yearly: pYearly })}</p>
                      </div>
                      <div className="shrink-0 sm:w-48">
                        <BillingActionButton endpoint="/api/ads-billing/checkout" body={{ kind: "plan", key: p.key, interval: pYearly ? "year" : "month" }} label={pYearly ? `Choose ${p.name} yearly` : `Choose ${p.name}`} variant="outline" disabled={!configured || !(pYearly ? annualPriceIdFor(p) : priceIdFor(p)) || Boolean(ws.suspendedAt)} />
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
            <p className="flex items-start justify-center gap-2 text-center text-xs text-muted-foreground"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />Secure payment by Stripe. We never store your card. {NO_GUARANTEE_LINE}</p>
          </section>
        )}
        {paid && <p className="text-sm text-muted-foreground">To switch plan, change your card or cancel, use Manage subscription above.</p>}

        {(passBuyable || passOn) && (
          <Card className="border-2 border-primary">
            <CardHeader>
              <CardDescription>Need more than your plan?</CardDescription>
              <CardTitle>{UNLIMITED_WEEK.name} · {formatCents(UNLIMITED_WEEK.priceCents)} one-time</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              {UNLIMITED_WEEK_LINE}{passOn && ws.unlimitedUntil ? ` Yours runs until ${formatDate(ws.unlimitedUntil).slice(0, 10)}; another week adds 7 more days.` : ""}
            </CardContent>
            <CardFooter>
              <BillingActionButton endpoint="/api/ads-billing/checkout" body={{ kind: "topup", key: UNLIMITED_WEEK.key }} label={passOn ? "Add another week" : "Go unlimited for a week"} variant="outline" disabled={!configured || !passBuyable} />
            </CardFooter>
          </Card>
        )}

        <section className="space-y-3" aria-label="Credit packs">
          <div className="space-y-1">
            <h2 className="text-xl font-semibold">{paid ? "Need more credits?" : "No subscription? Buy credits once"}</h2>
            <p className="text-sm text-muted-foreground">Pay once, no monthly plan needed. Credits from a pack never expire.</p>
          </div>
          {ADS_TOPUPS.map((t) => (
            <Card key={t.key}>
              <CardContent className="flex flex-col gap-3 pt-6 sm:flex-row sm:items-center sm:justify-between">
                <p className="flex flex-wrap items-baseline gap-x-2"><span className="font-display text-lg font-medium">{t.name}</span><span className="font-semibold tabular-nums">{formatCents(t.priceCents)}</span><span className="text-sm text-muted-foreground">once · about {t.credits} ads</span></p>
                <div className="shrink-0 sm:w-48">
                  <BillingActionButton endpoint="/api/ads-billing/checkout" body={{ kind: "topup", key: t.key }} label={`Buy ${t.name}`} variant="outline" disabled={!configured || !priceIdFor(t) || Boolean(ws.suspendedAt)} />
                </div>
              </CardContent>
            </Card>
          ))}
        </section>

        {payments.length > 0 && (
          <section className="space-y-2" aria-label="Payments" data-section="payments">
            <h2 className="text-xl font-semibold">Payments</h2>
            <div className="rounded-xl border border-border bg-card px-4 pb-2">
              <Table>
                <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>What</TableHead><TableHead className="text-right">Paid</TableHead><TableHead className="text-right">Receipt</TableHead></TableRow></TableHeader>
                <TableBody>
                  {payments.map((p) => (
                    <TableRow key={`${p.at.toISOString()}-${p.ledgerRef ?? p.label}`}>
                      <TableCell className="text-muted-foreground">{shortDate(p.at, now)}</TableCell>
                      <TableCell>{p.label}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatCents(p.amountCents)}</TableCell>
                      <TableCell className="text-right">{p.receiptHref ? <a className="inline-flex min-h-11 items-center text-primary underline underline-offset-4" href={p.receiptHref} target="_blank" rel="noopener">Receipt</a> : null}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </section>
        )}

        <details className="group rounded-xl border border-border bg-card" data-section="credit-history">
          <summary className="flex min-h-11 cursor-pointer items-center px-4 text-lg font-semibold">Credit history</summary>
          <div className="px-4 pb-4">
            <Table>
              <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>What</TableHead><TableHead className="text-right">Credits</TableHead><TableHead className="text-right">Balance</TableHead></TableRow></TableHeader>
              <TableBody>
                {ledger.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="text-muted-foreground">{formatDate(l.createdAt)}</TableCell>
                    <TableCell>{l.reason === "topup" && l.note === EDIT_PASS_NOTE ? "Ad editor pass" : l.reason === "refund" && l.note === EDITOR_PASS_REFUNDED_NOTE ? "Ad editor pass refunded" : l.reason === "offer_bonus" && l.note === PROOF_REWARD_NOTE ? "Thank-you for your feedback" : l.reason === "offer_bonus" && l.note?.startsWith(BOOST_NOTE) ? "Bonus boost (expires)" : l.reason === "expire" && l.note?.startsWith(BOOST_NOTE) ? "Unused bonus boost expired" : REASON_LABELS[l.reason] ?? l.reason}{l.stripeRef && paidByRef.has(l.stripeRef) ? <span className="block text-xs text-muted-foreground">{formatCents(paidByRef.get(l.stripeRef)!)} paid</span> : null}</TableCell>
                    <TableCell className="text-right tabular-nums">{l.delta > 0 ? `+${l.delta}` : l.delta}</TableCell>
                    <TableCell className="text-right tabular-nums">{l.balanceAfter}</TableCell>
                  </TableRow>
                ))}
                {ledger.length === 0 && <TableRow><TableCell colSpan={4} className="text-muted-foreground">No credit activity yet.</TableCell></TableRow>}
              </TableBody>
            </Table>
          </div>
        </details>
        <p className="text-center text-sm text-muted-foreground">Questions? <a className="inline-flex min-h-11 items-center text-primary underline underline-offset-4" href={SUPPORT_MAILTO}>Write to us</a> at {SUPPORT_EMAIL}.</p>
      </main>
    </div>
  );
}

/** The ONE recommended plan: price first, the only gold button, the real guarantee. The first-month offer when this workspace has it open. */
function RecommendedPlan({ plan, yearly, item, now, disabled }: { plan: AdsPlanTier; yearly: boolean; item?: BillingLaunchOffer; now: Date; disabled: boolean }) {
  const name = planDisplayName(plan);
  const left = item?.expiresAt ? formatCountdown(item.expiresAt.getTime() - now.getTime()) : "";
  const today = item ? formatCents(offerFirstPaymentCents(item.offer)) : "";
  return (
    <Card className="glow-primary border-2 border-primary" data-recommended-plan={plan.key} data-first-month={item ? "open" : "none"}>
      <CardHeader>
        <CardDescription>Recommended · you post the ads</CardDescription>
        <CardTitle className="font-display text-2xl">{name}</CardTitle>
        {item ? (
          <>
            <p className="flex items-baseline gap-2"><span className="text-4xl font-semibold tabular-nums">{today}</span><span className="text-muted-foreground">your first month</span></p>
            <p className="text-sm text-muted-foreground">Then {formatCents(plan.priceCents)}/month. {PLAN_PRICE_LOCK}</p>
            {left && <p className="inline-flex items-center gap-1.5 text-sm font-medium tabular-nums"><Clock className="size-4" aria-hidden />{left} left at this price</p>}
          </>
        ) : yearly ? (
          <>
            <p className="flex items-baseline gap-2"><span className="text-4xl font-semibold tabular-nums">{formatCents(annualPriceCents(plan))}</span><span className="text-muted-foreground">/ year</span></p>
            <p className="text-sm text-muted-foreground">Pay for {ANNUAL_MONTHS_PAID} months, get {ANNUAL_MONTHS}. You save {formatCents(plan.priceCents * (ANNUAL_MONTHS - ANNUAL_MONTHS_PAID))}.</p>
          </>
        ) : (
          <>
            <p className="flex items-baseline gap-2"><span className="text-4xl font-semibold tabular-nums">{formatCents(plan.priceCents)}</span><span className="text-muted-foreground">/ month</span></p>
            <p className="text-sm text-muted-foreground">{PLAN_PRICE_LOCK}</p>
          </>
        )}
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <ul className="space-y-2">{DEPT_GETS.slice(0, 4).map((g) => <li key={g} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-primary" />{g}</li>)}</ul>
        <p className="flex gap-2 border-t border-border pt-3 text-muted-foreground"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />{ADS_GUARANTEE}</p>
      </CardContent>
      <CardFooter className="flex-col items-stretch gap-2">
        {item ? (
          <BillingActionButton endpoint="/api/ads-billing/checkout" body={{ kind: "offer", key: item.offer.key, placement: item.declined ? "billing_resume" : "billing_offer" }} label={item.declined ? `Resume checkout for ${today}` : `Start for ${today}`} disabled={disabled} />
        ) : (
          <BillingActionButton endpoint="/api/ads-billing/checkout" body={{ kind: "plan", key: plan.key, interval: yearly ? "year" : "month" }} label={yearly ? `Choose ${name} yearly` : `Start ${name}`} disabled={disabled} />
        )}
        <p className="text-center text-xs text-muted-foreground">{item ? launchOfferTerms(item.offer) : checkoutTerms(plan, { yearly })}</p>
      </CardFooter>
    </Card>
  );
}

function IntervalToggle({ yearly }: { yearly: boolean }) {
  const base = "rounded-lg px-3 py-1.5 text-sm font-medium transition-colors";
  return (
    <div className="inline-flex rounded-xl border border-border bg-card p-1" role="group" aria-label="Billing interval">
      <Link href="/ads/billing" scroll={false} aria-pressed={!yearly} className={`${base} ${!yearly ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>Monthly</Link>
      <Link href="/ads/billing?billing=year" scroll={false} aria-pressed={yearly} className={`${base} ${yearly ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>Yearly · 2 months free</Link>
    </div>
  );
}

function Notice({ tone, children }: { tone: "ok" | "warn" | "muted"; children: React.ReactNode }) {
  const cls = tone === "warn" ? "border-[var(--warning)]/40 bg-[var(--warning)]/10 text-foreground" : tone === "ok" ? "border-primary bg-primary/10 text-foreground" : "border-border bg-card text-muted-foreground";
  return <div role="status" className={`rounded-xl border p-4 text-sm ${cls}`}>{children}</div>;
}
