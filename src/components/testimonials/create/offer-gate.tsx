"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { FirstVideoOfferCard } from "@/components/testimonials/first-video-offer-card";
import { getPlan, type AdsPlanKey } from "@/lib/ads/billing-config";
import { formatCents } from "@/lib/ads/billing-format";
import { track, trackOnce } from "@/lib/analytics/track";
import { Loader2 } from "lucide-react";
import {
  checkFirstVideoEligibility,
  FIRST_VIDEO_OFFER,
  formatUsd,
  GUARANTEE,
  isLegacyTestimonialSubscriber,
  perVideoUsd,
  VIDEO_PACK_OFFER,
  videosLabel,
} from "@/lib/first-video-offer";
import { TESTIMONIALS_PER_MONTH, testimonialMonthlyPlans } from "@/lib/hub/money-model";

export interface OfferUserLike {
  plan: string;
  subscriptionStatus: string;
  stripeSubscriptionId?: string | null;
  bonusMinutes: number;
  ozzyPlan?: {
    key: string;
    name: string;
    active: boolean;
    subscriptionStatus?: string;
    testimonialsPerMonth: number;
  } | null;
  testimonialPurchases?: {
    totalCount: number;
    oneTimeCount: number;
  } | null;
}

function hasActiveOzzyMonthlyTestimonials(u: OfferUserLike | null | undefined): boolean {
  return Boolean(u?.ozzyPlan?.active && u.ozzyPlan.testimonialsPerMonth > 0);
}

function liveMonthlyPlans() {
  return testimonialMonthlyPlans()
    .map((k) => ({ key: k, tier: getPlan(k), videos: TESTIMONIALS_PER_MONTH[k] }))
    .filter((x): x is { key: AdsPlanKey; tier: NonNullable<ReturnType<typeof getPlan>>; videos: number } => Boolean(x.tier));
}

/** Client-side guess at offer eligibility; the server enforces it (409 hides the card). */
export function offerLikelyEligible(u: OfferUserLike | null): boolean {
  if (!u) return false;
  if (hasActiveOzzyMonthlyTestimonials(u)) return false;
  const purchaseCount = u.testimonialPurchases != null ? (u.testimonialPurchases.totalCount > 0 ? 1 : 0) : u.bonusMinutes > 0 ? 1 : 0;
  return checkFirstVideoEligibility({
    plan: u.plan,
    subscriptionStatus: u.subscriptionStatus,
    stripeSubscriptionId: u.stripeSubscriptionId ?? null,
    purchaseCount,
  }).eligible;
}

/** Signed-in claim of the first-video starter pack (Stripe checkout via /api/stripe/credits). */
export async function claimFirstVideo(): Promise<{ ok: true } | { ok: false; error: string; unavailable: boolean }> {
  try {
    const res = await fetch("/api/stripe/credits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ offer: FIRST_VIDEO_OFFER.key }),
    });
    const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
    if (!res.ok || !data.url) return { ok: false, error: data.error || "Couldn't open checkout. Please try again.", unavailable: res.status === 409 };
    track("begin_checkout", { product: "testimonials", offer: FIRST_VIDEO_OFFER.key, value: FIRST_VIDEO_OFFER.priceCents / 100, currency: "USD" });
    window.location.href = data.url;
    return { ok: true };
  } catch {
    return { ok: false, error: "Couldn't reach checkout. Check your connection and try again.", unavailable: false };
  }
}

async function postCheckout(url: string, body: unknown): Promise<string | null> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
    if (!res.ok || !data.url) return data.error || "Couldn't open checkout. Please try again.";
    window.location.href = data.url;
    return null;
  } catch {
    return "Couldn't reach checkout. Check your connection and try again.";
  }
}

/** Shown when the user has no minutes left: Launch Kit if eligible; else one-time pack + live monthly plan option. */
export function OutOfMinutes({ user, placement, onBeforeCheckout }: { user: (OfferUserLike & { id?: string; email?: string }) | null; placement: string; onBeforeCheckout?: () => void }) {
  const [unavailable, setUnavailable] = useState(false);
  const eligible = !unavailable && offerLikelyEligible(user);
  const legacy = Boolean(
    user && isLegacyTestimonialSubscriber({ plan: user.plan, subscriptionStatus: user.subscriptionStatus, stripeSubscriptionId: user.stripeSubscriptionId ?? null }),
  );
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const monthlyPlans = liveMonthlyPlans();
  const leadMonthly = monthlyPlans[0] ?? null;

  useEffect(() => {
    if (eligible) trackOnce(`testi_offer_view_${placement}`, "offer_view", { product: "testimonials", placement });
  }, [eligible, placement]);

  async function claim() {
    setLoading("offer");
    setError(null);
    onBeforeCheckout?.();
    const r = await claimFirstVideo();
    if (!r.ok) {
      setError(r.error);
      if (r.unavailable) setUnavailable(true);
      setLoading(null);
    }
  }

  async function buyPack() {
    setLoading(VIDEO_PACK_OFFER.key);
    setError(null);
    onBeforeCheckout?.();
    track("begin_checkout", { product: "testimonials", offer: VIDEO_PACK_OFFER.key, value: VIDEO_PACK_OFFER.priceCents / 100, currency: "USD" });
    const err = await postCheckout("/api/stripe/credits", { offer: VIDEO_PACK_OFFER.key });
    if (err) {
      setError(err);
      setLoading(null);
    }
  }

  return (
    <div className="space-y-4">
      {error ? <p role="alert" className="rounded-xl border border-[oklch(0.7_0.17_25/0.5)] bg-[oklch(0.7_0.17_25/0.12)] p-3 text-sm text-[oklch(0.86_0.1_25)]">{error}</p> : null}
      {eligible ? (
        <FirstVideoOfferCard onClaim={claim} loading={loading === "offer"} ctaLabel="Film this video" />
      ) : (
        <div className="rounded-2xl border border-border bg-[oklch(0.2_0.07_295/0.6)] p-6">
          <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-[var(--studio-gold)]">Out of videos</p>
          <h3 className="font-display mt-1 text-2xl font-medium">{legacy || hasActiveOzzyMonthlyTestimonials(user) ? "Need more videos this month?" : "Keep making review videos"}</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            {VIDEO_PACK_OFFER.name}: {videosLabel(VIDEO_PACK_OFFER.minutes)}, up to 60s each, for {formatUsd(VIDEO_PACK_OFFER.priceCents)} once ({perVideoUsd(VIDEO_PACK_OFFER.priceCents, VIDEO_PACK_OFFER.minutes)} a video). {legacy || hasActiveOzzyMonthlyTestimonials(user) ? "Pack videos never expire." : "No subscription."}
          </p>
          <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center">
            <button type="button" disabled={loading !== null} onClick={() => void buyPack()} className="spellbar__cta inline-flex h-11 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold disabled:opacity-70">
              {loading === VIDEO_PACK_OFFER.key ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}Get the {VIDEO_PACK_OFFER.name}: {formatUsd(VIDEO_PACK_OFFER.priceCents)}
            </button>
            {legacy ? (
              <Link href="/dashboard/billing" onClick={onBeforeCheckout} className="inline-flex h-11 items-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                Buy single minutes or manage plan
              </Link>
            ) : hasActiveOzzyMonthlyTestimonials(user) ? (
              <>
                <Link href="/dashboard/billing" onClick={onBeforeCheckout} className="inline-flex h-11 items-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                  Buy extra single videos
                </Link>
                <Link href="/ads/billing" onClick={onBeforeCheckout} className="inline-flex h-11 items-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline sm:ml-auto">
                  Manage Ozzy {user!.ozzyPlan!.name}
                </Link>
              </>
            ) : leadMonthly ? (
              <Link href="/ads/billing" onClick={onBeforeCheckout} className="inline-flex h-11 items-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                Need monthly videos? Ozzy {leadMonthly.tier.name} ({videosLabel(leadMonthly.videos)}/mo, {formatCents(leadMonthly.tier.priceCents)}/mo)
              </Link>
            ) : null}
            {!legacy && !hasActiveOzzyMonthlyTestimonials(user) ? (
              <Link href="/dashboard/billing" onClick={onBeforeCheckout} className="inline-flex h-11 items-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline sm:ml-auto">
                Billing &amp; packs
              </Link>
            ) : null}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">{GUARANTEE}</p>
        </div>
      )}
    </div>
  );
}

/** After a Launch Kit buyer's video is ready: pack continuity upsell + live Ozzy monthly plan option. */
export function LaunchUpsell({ user, placement }: { user: (OfferUserLike & { id?: string; email?: string }) | null; placement: string }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const subscribed = user?.subscriptionStatus === "active" || user?.subscriptionStatus === "trialing";
  const ozzyMonthly = hasActiveOzzyMonthlyTestimonials(user);
  const legacy = Boolean(
    user && isLegacyTestimonialSubscriber({ plan: user.plan, subscriptionStatus: user.subscriptionStatus, stripeSubscriptionId: user.stripeSubscriptionId ?? null }),
  );
  const show = !!user?.id && !!user.email && !subscribed && !ozzyMonthly && !legacy && user.bonusMinutes > 0;
  const leadMonthly = liveMonthlyPlans()[0] ?? null;

  useEffect(() => {
    if (show) trackOnce(`testi_upsell_view_${placement}`, "offer_view", { product: "testimonials", placement, offer: "launch_upsell" });
  }, [show, placement]);
  if (!show) return null;

  async function go() {
    setLoading(true);
    setError(null);
    track("begin_checkout", { product: "testimonials", offer: VIDEO_PACK_OFFER.key, value: VIDEO_PACK_OFFER.priceCents / 100, currency: "USD", placement });
    const err = await postCheckout("/api/stripe/credits", { offer: VIDEO_PACK_OFFER.key });
    if (err) {
      setError(err);
      setLoading(false);
    }
  }

  return (
    <section aria-labelledby={`upsell-${placement}`} className="pixel-frame bg-[linear-gradient(160deg,#3a2266,#1c0f36_70%,#2a1020)] p-6">
      <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-[var(--studio-gold)]">Next step</p>
      <h2 id={`upsell-${placement}`} className="font-display mt-1 text-2xl font-medium">Keep turning reviews into videos</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Add the {VIDEO_PACK_OFFER.name}: {videosLabel(VIDEO_PACK_OFFER.minutes)} for {formatUsd(VIDEO_PACK_OFFER.priceCents)} once ({perVideoUsd(VIDEO_PACK_OFFER.priceCents, VIDEO_PACK_OFFER.minutes)} a video). Credits never expire and there&apos;s no subscription.
      </p>
      {error ? <p role="alert" className="mt-3 text-sm text-[oklch(0.86_0.1_25)]">{error}</p> : null}
      <div className="mt-5 flex flex-wrap items-center gap-4">
        <button type="button" onClick={() => void go()} disabled={loading} className="spellbar__cta inline-flex h-11 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold disabled:opacity-70">
          {loading ? <Loader2 aria-hidden className="size-4 animate-spin" /> : null}Get the {VIDEO_PACK_OFFER.name}: {formatUsd(VIDEO_PACK_OFFER.priceCents)}
        </button>
        {leadMonthly ? (
          <Link href="/ads/billing" className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
            Monthly option: Ozzy {leadMonthly.tier.name} ({videosLabel(leadMonthly.videos)}/mo, {formatCents(leadMonthly.tier.priceCents)}/mo)
          </Link>
        ) : null}
      </div>
    </section>
  );
}
