import { randomUUID } from "node:crypto";
import type { ReferenceEntitlement } from "@prisma/client";
import type Stripe from "stripe";
import { getCookieUser } from "@/lib/auth";
import { AdsHttpError } from "@/lib/ads/workspace";
import { prisma } from "@/lib/prisma";
import { stripe } from "@/lib/stripe";
import { entitledWorkspace } from "./contracts";
import { REFERENCE_LIBRARY_PRODUCT, referenceStripeBinding, terminalReferenceSubscription } from "./billing-stripe";
import { matchesReferenceAttempt, syncReferenceCheckoutSession } from "./billing-sync-server";

const LIBRARY_PATH = "/dashboard/references";
const SESSION_ID = /^cs_(test|live)_\w{1,200}$/;
const HOUR = 60 * 60 * 1000;

function portalConfigId() {
  const id = process.env.STRIPE_REFERENCE_LIBRARY_PORTAL_CONFIGURATION_ID?.trim();
  return id && /^bpc_\w+$/.test(id) ? id : null;
}

function appOrigin() {
  try {
    const url = new URL(process.env.NEXT_PUBLIC_APP_URL ?? "");
    if (url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) return url.origin;
  } catch { /* Keep checkout off without a trusted return URL. */ }
  return null;
}

function checkoutConfig() {
  const priceId = process.env.STRIPE_REFERENCE_LIBRARY_PRICE_ID?.trim();
  const portal = portalConfigId();
  const origin = appOrigin();
  return priceId && /^price_\w+$/.test(priceId) && portal && origin && process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET
    ? { priceId, portal, origin } : null;
}

/** Configuration hint for rendering the entry button, not authorization or Stripe validation. */
export function referenceLibraryCheckoutEnabled(): boolean {
  return checkoutConfig() !== null;
}

async function billingOwner() {
  const user = await getCookieUser();
  if (!user) throw new AdsHttpError(401, "unauthenticated", "Sign in to manage Reference Library billing.");
  // Match the browser catalog's workspace selection; never accept billing identity or workspace from the client.
  const member = await prisma.adsWorkspaceMember.findFirst({
    where: { userId: user.id }, orderBy: { createdAt: "asc" }, select: { workspace: true, role: true },
  });
  if (!member || member.role !== "owner" || member.workspace.ownerId !== user.id) {
    throw new AdsHttpError(403, "owner_required", "Only the workspace owner can manage Reference Library billing.");
  }
  return member.workspace;
}

export async function referenceLibraryBillingOptions() {
  try {
    const workspace = await billingOwner();
    const row = await prisma.referenceEntitlement.findUnique({ where: { workspaceId: workspace.id } });
    return {
      canCheckout: !workspace.suspendedAt && !row?.revokedAt && (!row?.stripeSubscriptionId || terminalReferenceSubscription(row.stripeSubscriptionStatus)) && referenceLibraryCheckoutEnabled(),
      canManage: Boolean(row?.stripeCustomerId && portalConfigId() && appOrigin() && process.env.STRIPE_SECRET_KEY),
    };
  } catch (error) {
    if (error instanceof AdsHttpError) return { canCheckout: false, canManage: false };
    throw error;
  }
}

const unavailable = () => new AdsHttpError(503, "billing_unavailable", "Reference Library checkout is not available right now.");
const pending = () => new AdsHttpError(409, "checkout_pending", "A Reference Library checkout is already in progress. Try again shortly or contact support if it stays pending.");
const manage = () => new AdsHttpError(409, "has_subscription", "This workspace already has a Reference Library subscription. Use Manage subscription.");
const notFound = () => new AdsHttpError(404, "checkout_not_found", "Reference Library checkout not found.");

async function validatePortal(id: string) {
  const portal = await stripe.billingPortal.configurations.retrieve(id);
  const { subscription_cancel: cancel, subscription_update: update } = portal.features;
  if (!portal.active || !cancel.enabled || cancel.mode !== "at_period_end" || update.enabled) throw unavailable();
}

async function validatePrice(id: string) {
  const price = await stripe.prices.retrieve(id);
  if (!price.active || price.metadata?.product !== REFERENCE_LIBRARY_PRODUCT || price.type !== "recurring" ||
      price.billing_scheme !== "per_unit" || price.recurring?.usage_type !== "licensed" || price.custom_unit_amount ||
      price.transform_quantity || !(price.unit_amount && price.unit_amount > 0)) throw unavailable();
}

function sessionMatches(row: ReferenceEntitlement | null, session: Stripe.Checkout.Session): row is ReferenceEntitlement {
  const binding = referenceStripeBinding(session.metadata);
  return Boolean(binding && matchesReferenceAttempt(row, binding) && session.mode === "subscription" &&
    (!row.stripeCheckoutId || row.stripeCheckoutId === session.id));
}

async function openCheckout(row: ReferenceEntitlement, origin: string) {
  // Stripe retains idempotency results for at least 24h. If its ID was never saved and the key
  // is near that horizon, fail closed instead of creating a second possibly payable session.
  if (!row.stripeAttemptAt || !row.stripeAttemptId || !row.stripePriceId || Date.now() - row.stripeAttemptAt.getTime() >= 23 * HOUR) throw pending();
  const metadata = { product: REFERENCE_LIBRARY_PRODUCT, workspaceId: row.workspaceId, attemptId: row.stripeAttemptId, priceId: row.stripePriceId };
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    // Checkout creates a dedicated customer. Never share any Ads/testimonial Stripe customer ID.
    payment_method_types: ["card"],
    line_items: [{ price: row.stripePriceId, quantity: 1 }],
    metadata,
    subscription_data: { metadata },
    success_url: `${origin}${LIBRARY_PATH}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}${LIBRARY_PATH}?checkout=canceled`,
    consent_collection: { terms_of_service: "required" },
    custom_text: {
      terms_of_service_acceptance: { message: `I agree to the [Komendly Terms of Service and Refund Policy](${origin}/terms).` },
      submit: { message: "Workspace Reference Library access only. No Ads plan, rendering credits or Meta connection is included or required. Stripe charges the price shown here now and at each renewal until canceled. Cancel future renewals under Manage subscription in the Reference Library; access lasts through the paid period. Access requires successful payment." },
    },
  }, { idempotencyKey: `reference-library-checkout:${row.stripeAttemptId}` });
  if (!sessionMatches(row, session)) throw pending();
  await prisma.referenceEntitlement.updateMany({
    where: { workspaceId: row.workspaceId, stripeAttemptId: row.stripeAttemptId, stripeCheckoutId: null },
    data: { stripeCheckoutId: session.id, stripeVersion: { increment: 1 } },
  });
  if (session.status !== "open" || !session.url) throw pending();
  return { url: session.url };
}

export async function startReferenceLibraryCheckout() {
  const workspace = await billingOwner();
  if (workspace.suspendedAt) throw new AdsHttpError(403, "suspended", "This workspace is suspended.");
  const config = checkoutConfig();
  if (!config) throw unavailable();

  for (let retry = 0; retry < 5; retry++) {
    const row = await prisma.referenceEntitlement.findUnique({ where: { workspaceId: workspace.id } });
    if (row?.revokedAt) throw new AdsHttpError(403, "reference_revoked", "Reference Library access has been revoked for this workspace. Contact support.");
    const access = entitledWorkspace({ ...workspace, referenceEntitlement: row }, new Date());
    if (access === "full") throw new AdsHttpError(409, "access_included", "Your plan already includes the Reference Library.");
    if (access === "standalone") throw row?.stripeSubscriptionId ? manage() : new AdsHttpError(409, "access_included", "Your workspace already has Reference Library access.");
    if (row?.stripeAttemptId) {
      if (!row.stripeCheckoutId) return openCheckout(row, config.origin);
      const session = await stripe.checkout.sessions.retrieve(row.stripeCheckoutId);
      if (!sessionMatches(row, session)) throw pending();
      if (session.status === "open" && session.url) return { url: session.url };
      if (session.status === "complete" && !terminalReferenceSubscription(row.stripeSubscriptionStatus)) {
        await syncReferenceCheckoutSession(session);
        const current = await prisma.referenceEntitlement.findUnique({ where: { workspaceId: workspace.id } });
        if (current && terminalReferenceSubscription(current.stripeSubscriptionStatus)) continue;
        throw current?.stripeSubscriptionId ? manage() : pending();
      }
      // Rotate only after Stripe confirms there is no remaining payable checkout or live subscription.
      if (!(session.status === "expired" && !row.stripeSubscriptionId) &&
          !((session.status === "complete" || session.status === "expired") && terminalReferenceSubscription(row.stripeSubscriptionStatus))) throw pending();
    }

    await validatePrice(config.priceId);
    await validatePortal(config.portal);
    const claim = {
      stripeAttemptId: randomUUID(), stripeAttemptAt: new Date(), stripePriceId: config.priceId,
      stripeCheckoutId: null, stripeCustomerId: null, stripeSubscriptionId: null, stripeSubscriptionStatus: null,
    };
    const changed = row
      ? await prisma.referenceEntitlement.updateMany({
        where: { workspaceId: workspace.id, stripeVersion: row.stripeVersion, revokedAt: null, expiresAt: { lte: new Date() } },
        data: { ...claim, stripeVersion: { increment: 1 } },
      })
      : await prisma.referenceEntitlement.createMany({ data: { workspaceId: workspace.id, expiresAt: new Date(0), ...claim }, skipDuplicates: true });
    if (!changed.count) continue; // another request won; reuse its attempt
    const claimed = await prisma.referenceEntitlement.findUnique({ where: { workspaceId: workspace.id } });
    if (!claimed || claimed.stripeAttemptId !== claim.stripeAttemptId || claimed.revokedAt) throw pending();
    return openCheckout(claimed, config.origin);
  }
  throw pending();
}

/** Payment return: same owner and attempt, no implicit login and no credit or Ads writes. */
export async function syncReferenceLibraryCheckoutReturn(sessionId: string | null) {
  const workspace = await billingOwner();
  if (!sessionId || !SESSION_ID.test(sessionId)) throw notFound();
  const row = await prisma.referenceEntitlement.findUnique({ where: { workspaceId: workspace.id } });
  if (!row?.stripeAttemptId || (row.stripeCheckoutId && row.stripeCheckoutId !== sessionId)) throw notFound();
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  if (session.id !== sessionId || !sessionMatches(row, session)) throw notFound();
  await syncReferenceCheckoutSession(session);
  const latest = await prisma.referenceEntitlement.findUnique({ where: { workspaceId: workspace.id } });
  if (!latest || latest.stripeAttemptId !== row.stripeAttemptId) return { status: "inactive" } as const;
  const active = !workspace.suspendedAt && !latest.revokedAt && latest.expiresAt > new Date();
  return { status: active ? "active" : workspace.suspendedAt || latest.revokedAt || session.status === "expired" ||
    terminalReferenceSubscription(latest.stripeSubscriptionStatus) ? "inactive" : "pending" } as const;
}

export async function openReferenceLibraryBillingPortal() {
  const workspace = await billingOwner();
  const configuration = portalConfigId();
  const origin = appOrigin();
  if (!configuration || !origin || !process.env.STRIPE_SECRET_KEY) throw unavailable();
  const row = await prisma.referenceEntitlement.findUnique({ where: { workspaceId: workspace.id } });
  if (!row?.stripeCustomerId) throw new AdsHttpError(404, "no_subscription", "No Reference Library subscription found.");
  await validatePortal(configuration);
  const session = await stripe.billingPortal.sessions.create({ customer: row.stripeCustomerId, configuration, return_url: `${origin}${LIBRARY_PATH}` });
  return { url: session.url };
}
