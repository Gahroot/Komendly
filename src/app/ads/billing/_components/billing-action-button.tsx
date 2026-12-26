"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { track } from "@/lib/analytics/track";
import { useShopifyBilling } from "@/components/shopify/billing-context";

interface Props {
  endpoint: "/api/ads-billing/checkout" | "/api/ads-billing/portal";
  body?: { kind: "plan" | "topup" | "offer"; key: string; /** $9 unlock: come back to this run page after paying (e.g. the new-ad page). */ returnRunId?: string; /** Editor pass: the ad being edited, so Stripe returns to its page. */ returnAdId?: string; interval?: "month" | "year"; weekTrial?: boolean; offer?: "studio_launch"; placement?: "trial_upsell" | "downsell" | "early_ready" | "early_offer" | "unlock_pack" | "unlock_pack_next" | "trial_done" | "post_download" | "locked_bonus" | "studio_launch" | "autopilot_offer" | "unlock_upsell" | "bfcm_run" | "bfcm_page" | "billing_offer" | "billing_resume" | "editor_paywall" | "giveaway"; promo?: "bfcm" };
  label: string;
  disabled?: boolean;
  variant?: "default" | "outline";
  /** Extra classes on the button (e.g. let a long label wrap on phones). */
  className?: string;
}

async function startBilling(endpoint: Props["endpoint"], body: Props["body"]): Promise<void> {
  if (endpoint === "/api/ads-billing/checkout" && body) {
    track("begin_checkout", { kind: body.kind, plan: body.key, ...(body.interval ? { interval: body.interval } : {}), ...(body.placement ? { placement: body.placement } : {}) });
    if (body.placement === "trial_upsell") track("upsell_accepted", { kind: body.kind, plan: body.key });
    if (body.placement === "downsell") track("downsell_accepted", { kind: body.kind, plan: body.key });
  }
  const res = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const data: { url?: string | null; error?: string } = await res.json().catch(() => ({}));
  if (res.ok && data.url) window.location.assign(data.url);
  else toast.error(data.error ?? "Couldn't open billing. Try again.");
}

/**
 * Opens Stripe Checkout once for the plan picked on the pricing page (?plan=), then drops ?plan so Back doesn't reopen it.
 * `request` is chosen on the server (autoCheckoutRequest): the viewer's open first-month offer when they have one, else the plan.
 */
export function AutoCheckout({ request, planName, firstMonth }: { request: { kind: "plan" | "offer"; key: string; interval?: "month" | "year"; weekTrial?: boolean; placement?: "billing_offer" }; planName: string; firstMonth?: string }) {
  const started = useRef(false);
  const shopify = useShopifyBilling();
  useEffect(() => {
    if (shopify || started.current) return;
    started.current = true;
    const url = new URL(window.location.href);
    url.searchParams.delete("plan");
    window.history.replaceState(null, "", url.pathname + url.search);
    void startBilling("/api/ads-billing/checkout", request).catch(() => toast.error("Couldn't open billing. Try again."));
  }, [request, shopify]);
  if (shopify) return null;
  return <p role="status" className="rounded-xl border border-primary/40 bg-primary/10 px-4 py-3 text-sm">Opening secure checkout for {planName}{firstMonth ? ` (${firstMonth} first month)` : ""}… If nothing happens, use the button below.</p>;
}

/** Starts Stripe Checkout / Customer Portal and redirects. */
export function BillingActionButton({ endpoint, body, label, disabled, variant = "default", className }: Props) {
  const [busy, setBusy] = useState(false);
  const shopify = useShopifyBilling();
  async function go() {
    setBusy(true);
    try {
      await startBilling(endpoint, body);
    } finally {
      setBusy(false);
    }
  }
  // Shopify-billed account: nothing here can start a Stripe payment. The one action is "manage it in Shopify".
  if (shopify) {
    return (
      <Button asChild className={className ? `w-full ${className}` : "w-full"} variant={variant === "default" ? "outline" : variant}>
        <a href={shopify.adminUrl} target="_blank" rel="noopener noreferrer" data-shopify-billing>{endpoint === "/api/ads-billing/portal" ? "Manage in Shopify" : "Choose a plan in Shopify"}</a>
      </Button>
    );
  }
  return (
    <Button className={className ? `w-full ${className}` : "w-full"} variant={variant} data-pricing-plan={body ? `${body.kind === "plan" ? "" : `${body.kind}:`}${body.key}` : undefined} data-pricing-interval={body?.interval} disabled={disabled || busy} onClick={() => void go()}>
      {busy ? "Opening…" : label}
    </Button>
  );
}
