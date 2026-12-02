"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2, Sparkles } from "lucide-react";
import { useShopifyBilling } from "@/components/shopify/billing-context";
import { LinkShare } from "./link-share";

/** Your link + a big Copy button + the phone's Share button. The message that gets sent is unchanged. */
export function ReferShare({ link }: { link: string }) {
  const text = `I make my Facebook & Instagram ads with Komendly: paste your website and it designs them for you. This link gets you 20 free ads (the normal free pack is 10): ${link}`;
  return <LinkShare link={link} label="Your link" shareTitle="20 free ads for your business" subject="20 free ads for your business" shareText={text} />;
}

/** Free month of Starter: Stripe Checkout with a 30-day trial (card required). */
export function ClaimFreeMonthButton() {
  const [busy, setBusy] = useState(false);
  const shopify = useShopifyBilling();
  // Billed by Shopify: no Stripe checkout; the plan is handled in the Shopify admin.
  if (shopify) return <a href={shopify.adminUrl} target="_blank" rel="noopener noreferrer" data-shopify-billing className="spellbar__cta inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl px-5 font-semibold">Manage my plan in Shopify</a>;
  async function go() {
    setBusy(true);
    try {
      const res = await fetch("/api/ads-billing/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: "referral_free_month", key: "starter" }) });
      const data: { url?: string | null; error?: string } = await res.json().catch(() => ({}));
      if (res.ok && data.url) window.location.assign(data.url);
      else toast.error(data.error ?? "Couldn't open checkout. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" disabled={busy} onClick={() => void go()} className="spellbar__cta inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl px-5 font-semibold disabled:opacity-70 sm:w-auto">
      {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}
      Claim your free month
    </button>
  );
}
