import { isManagedStripeObject } from "@/lib/managed/offer";
import { NextRequest, NextResponse } from "next/server";
import { recordWebhookFailure } from "@/lib/ops/webhook-failure";
import Stripe from "stripe";
import { stripe, mapStripeStatus, minutesForStoredPlan, resolveSubscriptionPlan } from "@/lib/stripe";
import { prisma } from "@/lib/prisma";
import { isAdsStripeObject } from "@/lib/ads/billing-stripe";
import { fulfilCreditPurchase } from "@/lib/credit-fulfilment";
import { testimonialPaidAlert } from "@/lib/ads/founder-alert";
import { recordCheckoutRecovered } from "@/lib/growth/checkout-recovery";
import { recordCheckoutSession } from "@/lib/growth/checkout-recovery-server";
import { recordPaymentFailed, recordTestimonialChurn, recordWinbackPayment } from "@/lib/growth/winback";

import { handleReferenceStripeEvent } from "@/lib/reference-library/billing-sync-server";

export async function POST(request: NextRequest) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error("STRIPE_WEBHOOK_SECRET is not set");
    return NextResponse.json({ error: "Webhook secret not configured" }, { status: 500 });
  }

  const body = await request.text();
  const signature = request.headers.get("stripe-signature");

  if (!signature) {
    return NextResponse.json({ error: "No signature" }, { status: 400 });
  }

  let event: Stripe.Event;

  try {
    event = stripe.webhooks.constructEvent(body, signature, webhookSecret);
  } catch (err) {
    console.error("Webhook signature verification failed:", err);
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  console.log(`Received Stripe webhook: ${event.type}`);

  // Website2ads events are handled by /api/ads-billing/webhook; ignore them here.
  if (isAdsStripeObject(event.data.object)) {
    return NextResponse.json({ received: true, ignored: "ads" });
  }

  // Nolan's done-for-you clients (payment links): not a Komendly account, so no plan, minutes or recovery email.
  if (isManagedStripeObject(event.data.object)) {
    return NextResponse.json({ received: true, ignored: "managed" });
  }

  try {
    if (await handleReferenceStripeEvent(event)) {
      return NextResponse.json({ received: true, product: "reference_library" });
    }
    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        await handleCheckoutCompleted(session);
        break;
      }

      // Abandoned checkout (recovery): make sure the start is recorded, with the email Stripe captured.
      case "checkout.session.expired": {
        await recordCheckoutSession(prisma, event.data.object as Stripe.Checkout.Session, {}, "expired");
        break;
      }

      case "customer.subscription.created":
      case "customer.subscription.updated": {
        const subscription = event.data.object as Stripe.Subscription;
        await handleSubscriptionUpdate(subscription);
        break;
      }

      case "customer.subscription.deleted": {
        const subscription = event.data.object as Stripe.Subscription;
        await handleSubscriptionDeleted(subscription);
        break;
      }

      case "invoice.payment_succeeded": {
        const invoice = event.data.object as Stripe.Invoice;
        await handleInvoicePaymentSucceeded(invoice);
        break;
      }

      case "invoice.payment_failed": {
        const invoice = event.data.object as Stripe.Invoice;
        await handleInvoicePaymentFailed(invoice);
        break;
      }

      case "payment_intent.succeeded": {
        const paymentIntent = event.data.object as Stripe.PaymentIntent;
        // Handle one-time credit purchases
        if (paymentIntent.metadata?.type === "credit_purchase") {
          await handleCreditPurchase(paymentIntent);
        }
        break;
      }

      default:
        console.log(`Unhandled event type: ${event.type}`);
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error(`Error processing webhook ${event.type}:`, error);
    await recordWebhookFailure("stripe", event.type, error);
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
  }
}

async function handleCheckoutCompleted(session: Stripe.Checkout.Session) {
  // One-time payments (credit packs, first-video offer) are fulfilled on payment_intent.succeeded.
  if (session.mode !== "subscription") return;

  const userId = session.metadata?.userId;
  const customerId = session.customer as string;
  const subscriptionId = session.subscription as string;

  if (!userId) {
    console.error("No userId in checkout session metadata");
    return;
  }

  console.log(`Checkout completed for user ${userId}, subscription ${subscriptionId}`);

  // Retrieve the subscription and current bonus minutes in parallel
  const [subscription, existingUser] = await Promise.all([
    stripe.subscriptions.retrieve(subscriptionId),
    prisma.user.findUnique({ where: { id: userId }, select: { bonusMinutes: true } }),
  ]);
  const priceId = subscription.items.data[0]?.price.id;
  const resolved = resolveSubscriptionPlan(subscription);

  if (!resolved) {
    console.error(`Unknown price ID: ${priceId}`);
    return;
  }

  const { plan, minutes: minutesLimit } = resolved;
  const totalMinutesLimit = minutesLimit + (existingUser?.bonusMinutes ?? 0);

  // Get period dates from subscription item (Stripe API 2025+) with legacy top-level fallback
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const subData = subscription as any;
  const item = subscription.items?.data?.[0];
  const periodStart = (item?.current_period_start ?? subData.current_period_start) as number | undefined;
  const periodEnd = (item?.current_period_end ?? subData.current_period_end) as number | undefined;
  const periodStartDate = periodStart ? new Date(periodStart * 1000) : new Date();
  const periodEndDate = periodEnd ? new Date(periodEnd * 1000) : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

  // Update user with subscription details
  await prisma.user.update({
    where: { id: userId },
    data: {
      stripeCustomerId: customerId,
      stripeSubscriptionId: subscriptionId,
      subscriptionStatus: "active",
      subscriptionPriceId: priceId,
      plan: plan,
      minutesLimit: totalMinutesLimit,
      minutesUsed: 0,
      currentPeriodStart: periodStartDate,
      currentPeriodEnd: periodEndDate,
      lastUsageReset: new Date(),
    },
  });

  console.log(`User ${userId} upgraded to ${plan} with ${totalMinutesLimit} minutes/month`);
  // Founder PAID alert (never throws; once per subscription via the testimonial_paid marker).
  await recordCheckoutRecovered(prisma, { userId, billing: "testimonials", amountCents: session.amount_total ?? null, ref: `sub:${subscriptionId}` });
  await recordWinbackPayment(prisma, { userId, billing: "testimonials", amountCents: session.amount_total ?? null, ref: `sub:${subscriptionId}` });
  await testimonialPaidAlert({ userId, paymentId: `sub:${subscriptionId}`, amountCents: session.amount_total ?? null, what: `testimonials ${plan}`, kind: "subscription" });
}

function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const sub = invoice.parent?.subscription_details?.subscription;
  return sub ? (typeof sub === "string" ? sub : sub.id) : null;
}

async function handleSubscriptionUpdate(subscription: Stripe.Subscription) {
  const customerId = subscription.customer as string;
  const priceId = subscription.items.data[0]?.price.id;

  const user = await prisma.user.findUnique({
    where: { stripeCustomerId: customerId },
  });

  if (!user) {
    console.log(`No user found for customer ${customerId}`);
    return;
  }

  // Ignore updates for superseded subscriptions so stale events cannot overwrite the active one.
  if (user.stripeSubscriptionId && user.stripeSubscriptionId !== subscription.id) {
    console.log(`Ignoring update for non-active subscription ${subscription.id} (user ${user.id} has ${user.stripeSubscriptionId})`);
    return;
  }

  // Get period dates from subscription item (Stripe API 2025+) with legacy top-level fallback
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const subData = subscription as any;
  const item = subscription.items?.data?.[0];
  const periodStart = (item?.current_period_start ?? subData.current_period_start) as number | undefined;
  const periodEnd = (item?.current_period_end ?? subData.current_period_end) as number | undefined;
  const periodStartDate = periodStart ? new Date(periodStart * 1000) : new Date();
  const periodEndDate = periodEnd ? new Date(periodEnd * 1000) : new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

  const updateData: Record<string, unknown> = {
    subscriptionStatus: mapStripeStatus(subscription.status),
    subscriptionPriceId: priceId,
    currentPeriodStart: periodStartDate,
    currentPeriodEnd: periodEndDate,
    cancelAtPeriodEnd: subscription.cancel_at_period_end,
  };

  // Update plan and minutes if subscription is active and plan is valid (legacy prices keep legacy minutes)
  const resolved = resolveSubscriptionPlan(subscription, user.plan);
  if (subscription.status === "active" && resolved) {
    updateData.plan = resolved.plan;
    updateData.minutesLimit = resolved.minutes + user.bonusMinutes;
  }

  await prisma.user.update({
    where: { id: user.id },
    data: updateData,
  });

  console.log(`Subscription updated for user ${user.id}: status=${subscription.status}`);
}

async function handleSubscriptionDeleted(subscription: Stripe.Subscription) {
  const customerId = subscription.customer as string;

  const user = await prisma.user.findUnique({
    where: { stripeCustomerId: customerId },
  });

  if (!user) {
    console.log(`No user found for customer ${customerId}`);
    return;
  }

  // Do not let a stale canceled subscription wipe a replacement active subscription.
  if (user.stripeSubscriptionId && user.stripeSubscriptionId !== subscription.id) {
    console.log(`Ignoring delete for non-active subscription ${subscription.id} (user ${user.id} has ${user.stripeSubscriptionId})`);
    return;
  }

  // Downgrade to pending (no active subscription)
  await prisma.user.update({
    where: { id: user.id },
    data: {
      subscriptionStatus: "canceled",
      plan: "pending",
      minutesLimit: user.bonusMinutes, // Only keep bonus minutes
      stripeSubscriptionId: null,
      cancelAtPeriodEnd: false,
    },
  });

  // Win-back: churned AdsEvent (billing testimonials), once per subscription.
  await recordTestimonialChurn(prisma, { userId: user.id, subscriptionId: subscription.id, plan: user.plan });
  console.log(`Subscription deleted for user ${user.id}`);
}

async function handleInvoicePaymentSucceeded(invoice: Stripe.Invoice) {
  const customerId = invoice.customer as string;
  const needsWinback = Boolean(invoice.id && invoice.amount_paid > 0);
  const isRenewal = invoice.billing_reason === "subscription_cycle";
  if (!needsWinback && !isRenewal) return;

  const user = await prisma.user.findUnique({
    where: { stripeCustomerId: customerId },
  });
  if (!user) return;

  // Win-back: a previously failed invoice now paid (any billing reason). Never throws.
  if (needsWinback && invoice.id) {
    await recordWinbackPayment(prisma, { userId: user.id, billing: "testimonials", invoiceId: invoice.id, amountCents: invoice.amount_paid, ref: invoice.id });
  }
  if (!isRenewal) {
    return; // Only reset usage on subscription renewals
  }

  const subId = invoiceSubscriptionId(invoice);
  if (subId && user.stripeSubscriptionId && user.stripeSubscriptionId !== subId) {
    console.log(`Ignoring renewal invoice for non-active subscription ${subId} (user ${user.id} has ${user.stripeSubscriptionId})`);
    return;
  }

  // Reset usage for new billing period
  const baseMinutes = minutesForStoredPlan(user.plan, user.subscriptionPriceId);

  await prisma.user.update({
    where: { id: user.id },
    data: {
      minutesUsed: 0,
      minutesLimit: baseMinutes + user.bonusMinutes,
      lastUsageReset: new Date(),
      subscriptionStatus: "active",
    },
  });

  console.log(`Usage reset for user ${user.id} on subscription renewal`);
}

async function handleInvoicePaymentFailed(invoice: Stripe.Invoice) {
  const customerId = invoice.customer as string;
  const user = await prisma.user.findUnique({
    where: { stripeCustomerId: customerId },
  });

  if (!user) {
    return;
  }

  const subId = invoiceSubscriptionId(invoice);
  if (subId && user.stripeSubscriptionId && user.stripeSubscriptionId !== subId) {
    console.log(`Ignoring failed invoice for non-active subscription ${subId} (user ${user.id} has ${user.stripeSubscriptionId})`);
    return;
  }

  await prisma.user.update({
    where: { id: user.id },
    data: {
      subscriptionStatus: "past_due",
    },
  });

  if (invoice.id) await recordPaymentFailed(prisma, { userId: user.id, billing: "testimonials", invoiceId: invoice.id, subscriptionId: subId, amountCents: invoice.amount_due, plan: user.plan });
  console.log(`Payment failed for user ${user.id}`);
}

async function handleCreditPurchase(paymentIntent: Stripe.PaymentIntent) {
  const userId = paymentIntent.metadata?.userId;
  const minutes = parseInt(paymentIntent.metadata?.minutes || "0", 10);

  if (!userId || minutes <= 0) {
    console.error("Invalid credit purchase metadata");
    return;
  }

  // create-before-increment in one transaction; a replay (or the success-page sync) is a no-op
  const result = await fulfilCreditPurchase(prisma, {
    userId,
    stripePaymentId: paymentIntent.id,
    minutes,
    amountPaid: paymentIntent.amount,
  });
  // Founder PAID alert, also when the success-page sync fulfilled first (idempotent per PaymentIntent; never throws).
  await recordCheckoutRecovered(prisma, { userId, billing: "testimonials", amountCents: paymentIntent.amount, ref: paymentIntent.id });
  await recordWinbackPayment(prisma, { userId, billing: "testimonials", amountCents: paymentIntent.amount, ref: paymentIntent.id });
  await testimonialPaidAlert({ userId, paymentId: paymentIntent.id, amountCents: paymentIntent.amount, what: `testimonials ${paymentIntent.metadata?.offer ?? "credit pack"} (${minutes} min)`, kind: "pack" });
  if (result.status !== "fulfilled") {
    console.log(`Credit purchase ${paymentIntent.id} already fulfilled (${result.status})`);
    return;
  }

  console.log(`Added ${minutes} bonus minutes to user ${userId}`);
}
