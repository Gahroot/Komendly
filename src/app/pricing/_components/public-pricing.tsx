"use client";
// The public /pricing body. The page is cached for everyone, so it is rendered for a signed-out visitor: the real $197
// price, the $97 first month only as the honest condition (make your free ads first). When the visitor turns out to be
// signed in, one read-only call (/api/ads/pricing-viewer: the same rule the checkout enforces) says whether the $97 is
// really open for them (shown with its deadline, button goes to the checkout that applies it), or they are on a plan.
// Any failure leaves the signed-out view. Same layout as the signed-in /ads/pricing (AdsPricing).
import { useEffect, useState } from "react";
import { AdsPricing } from "@/components/billing/ads-pricing";
import type { FirstMonthView } from "@/lib/ads/plan-checkout";
import { planCheckoutPath } from "@/lib/ads/plan-checkout";

export interface PublicViewer { signedIn: boolean; firstMonth: FirstMonthView; onPlan: boolean }

/** Turns the /api/ads/pricing-viewer answer into what the page may say. Anything unexpected = no $97 (never guess it open). */
export function viewerFromResponse(json: unknown): PublicViewer {
  const none: PublicViewer = { signedIn: true, firstMonth: { state: "none" }, onPlan: false };
  if (!json || typeof json !== "object") return none;
  const j = json as { onPlan?: unknown; firstMonth?: { state?: unknown; expiresAt?: unknown } };
  const onPlan = j.onPlan === true;
  const st = j.firstMonth?.state;
  if (st === "open") {
    const at = typeof j.firstMonth?.expiresAt === "string" ? new Date(j.firstMonth.expiresAt) : null;
    return { signedIn: true, onPlan, firstMonth: { state: "open", expiresAt: at && !Number.isNaN(at.getTime()) ? at : null } };
  }
  if (st === "after_free_ads") return { signedIn: true, onPlan, firstMonth: { state: "after_free_ads" } };
  return { signedIn: true, onPlan, firstMonth: { state: "none" } };
}

export interface PublicPricingProps {
  yearly: boolean;
  /** The signed-out answer (from the server: "none" if the first month is not for sale at all). */
  initialFirstMonth: FirstMonthView;
  cyber?: { price: string; twelveMonthly: string; href: string };
  /** Tests: render a viewer without the network call. */
  viewer?: PublicViewer;
}

export function PublicPricing({ yearly, initialFirstMonth, cyber, viewer: fixed }: PublicPricingProps) {
  const [viewer, setViewer] = useState<PublicViewer>(fixed ?? { signedIn: false, firstMonth: initialFirstMonth, onPlan: false });
  useEffect(() => {
    if (fixed) return;
    const ac = new AbortController();
    // Signed out = 401 (no session): the page stays exactly as rendered. Any failure also leaves it as rendered.
    fetch("/api/ads/pricing-viewer", { signal: ac.signal, cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (j) setViewer(viewerFromResponse(j)); })
      .catch(() => undefined);
    return () => ac.abort();
  }, [fixed]);
  const path = (plan?: string, y = yearly) => (plan ? planCheckoutPath(plan, y) : y ? "/ads/billing?billing=year" : "/ads/billing");
  return (
    <AdsPricing
      yearly={yearly}
      basePath="/pricing"
      planHref={(plan, y = yearly) => (viewer.signedIn ? path(plan, y) : `/ads/signup?next=${encodeURIComponent(path(plan, y))}`)}
      freeHref={viewer.signedIn ? "/studio" : "/ads/signup?next=%2Fstudio"}
      firstMonth={viewer.firstMonth}
      onPlan={viewer.onPlan}
      cyber={cyber}
    />
  );
}
