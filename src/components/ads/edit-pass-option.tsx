"use client";

import { useEffect, useState } from "react";
import { BillingActionButton } from "@/app/ads/billing/_components/billing-action-button";
import { EDITOR_PASS, EDITOR_PASS_PRICE_CENTS } from "@/lib/ads/billing-config";
import { EDIT_PASS_DAYS } from "@/lib/ads/edit-contract";
import { useShopifyBilling } from "@/components/shopify/billing-context";

const usd = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

/**
 * The one-time editor pass as a small add-on line (e.g. under "your pack is unlocked"): what it is, one button. Draws nothing
 * until the server says the pass is for sale (the price env never reaches the browser), and never for a workspace that can
 * already edit (`canEdit`): a plan includes editing and a running pass is not sold twice.
 */
export function EditPassOption({ runId, placement, canEdit = false, passForSale }: { runId?: string; placement: "unlock_pack_next" | "editor_paywall"; canEdit?: boolean; passForSale?: boolean }) {
  const [asked, setAsked] = useState(false);
  const shopify = useShopifyBilling();
  useEffect(() => {
    if (passForSale !== undefined || canEdit) return;
    let live = true;
    fetch("/api/ads-billing/editor-pass", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { forSale?: unknown } | null) => { if (live) setAsked(d?.forSale === true); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [passForSale, canEdit]);
  if (canEdit || shopify || !(passForSale ?? asked)) return null;
  return (
    <div className="space-y-2 rounded-xl border bg-background/60 p-3" data-testid="edit-pass-option">
      <p className="text-sm font-semibold">Want to change the words or colours first?</p>
      <p className="text-sm text-muted-foreground">Edit any of your ads for {EDIT_PASS_DAYS} days. One payment, no subscription.</p>
      <BillingActionButton
        endpoint="/api/ads-billing/checkout"
        body={{ kind: "topup", key: EDITOR_PASS.key, placement, ...(runId ? { returnRunId: runId } : {}) }}
        label={`Get the editor pass for ${usd(EDITOR_PASS_PRICE_CENTS)}`}
      />
    </div>
  );
}
