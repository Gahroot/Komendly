"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BillingActionButton } from "@/app/ads/billing/_components/billing-action-button";
import { AD_DEPARTMENT_DISPLAY_NAME, EDITOR_PASS, EDITOR_PASS_PRICE_CENTS } from "@/lib/ads/billing-config";
import { EDIT_PASS_DAYS } from "@/lib/ads/edit-contract";
import { useShopifyBilling } from "@/components/shopify/billing-context";

const usd = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

/**
 * Shown instead of the editor when the workspace can't edit (free trial, or only the one-time $9 unlock). Lists what can
 * be changed, then offers the plans and, when it is for sale, the one-time editor pass.
 *
 * `passForSale`: decide it on the server (`editorPassForSale()` from billing-config) and pass it down. Left out, the card asks
 * /api/ads-billing/editor-pass once; until that answers (or if it fails) only "See plans" shows. The env never reaches the browser.
 */
export function EditPaywallCard({ workspaceId, adId, passForSale }: { workspaceId: string; adId?: string; passForSale?: boolean }) {
  const [asked, setAsked] = useState<boolean>(false);
  useEffect(() => {
    if (passForSale !== undefined) return;
    let live = true;
    fetch("/api/ads-billing/editor-pass", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { forSale?: unknown } | null) => { if (live) setAsked(d?.forSale === true); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [passForSale]);
  // Billed by Shopify: no one-time Stripe pass, only the plans (which the billing page sends to the Shopify admin).
  const shopify = useShopifyBilling();
  const forSale = !shopify && (passForSale ?? asked);
  return (
    <section className="space-y-3 rounded-2xl border border-primary/30 bg-primary/5 p-4 sm:p-5" aria-label="Editing is locked" data-workspace={workspaceId}>
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><Lock className="size-4 text-primary" aria-hidden /> Unlock editing for this ad</h3>
        <p className="text-sm text-muted-foreground">Change the words, the colours, the style and the photo of any ad. You can look around below; nothing is saved until you unlock it.</p>
      </div>
      <div id="edit-unlock-options" className={forSale ? "grid gap-3 sm:grid-cols-2" : "grid gap-3"}>
        <div className="flex flex-col justify-between gap-3 rounded-xl border bg-background/60 p-3" data-testid="edit-option-plan">
          <div className="space-y-1">
            <p className="text-sm font-semibold">{AD_DEPARTMENT_DISPLAY_NAME}</p>
            <p className="text-sm text-muted-foreground">Fresh ads every week, a coach, and editing on every ad. Included with any plan.</p>
          </div>
          <Button asChild variant={forSale ? "outline" : "default"}>
            <Link href="/ads/billing">See the plans</Link>
          </Button>
        </div>
        {forSale && (
          <div className="flex flex-col justify-between gap-3 rounded-xl border bg-background/60 p-3" data-testid="edit-option-pass">
            <div className="space-y-1">
              <p className="text-sm font-semibold">Just editing</p>
              <p className="text-sm text-muted-foreground">Edit any of your ads for {EDIT_PASS_DAYS} days. One payment, no subscription.</p>
            </div>
            <BillingActionButton
              endpoint="/api/ads-billing/checkout"
              body={{ kind: "topup", key: EDITOR_PASS.key, placement: "editor_paywall", ...(adId ? { returnAdId: adId } : {}) }}
              label={`Get the editor pass for ${usd(EDITOR_PASS_PRICE_CENTS)}`}
            />
          </div>
        )}
      </div>
    </section>
  );
}
