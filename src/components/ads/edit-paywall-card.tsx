"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BillingActionButton } from "@/app/ads/billing/_components/billing-action-button";
import { EDITOR_PASS, EDITOR_PASS_PRICE_CENTS } from "@/lib/ads/billing-config";
import { EDIT_PASS_DAYS } from "@/lib/ads/edit-contract";

const usd = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

/** Honest, plain line under the heading (exported so a test pins the wording). */
export function paywallLine(passForSale: boolean): string {
  return passForSale
    ? `Included with any plan, or ${usd(EDITOR_PASS_PRICE_CENTS)} one time for ${EDIT_PASS_DAYS} days of editing.`
    : "Included with any plan.";
}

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
  const forSale = passForSale ?? asked;
  return (
    <section className="space-y-3 rounded-2xl border border-primary/30 bg-primary/5 p-4 sm:p-5" aria-label="Editing is locked" data-workspace={workspaceId}>
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 text-sm font-semibold"><Lock className="size-4 text-primary" aria-hidden /> Unlock editing for this ad</h3>
        <p className="text-sm text-muted-foreground">Change the words, the colours, the style and the photo of any ad. You can look around below; nothing is saved until you unlock it.</p>
        <p className="text-sm font-medium">{paywallLine(forSale)}</p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        {forSale && (
          <div className="sm:w-64">
            <BillingActionButton
              endpoint="/api/ads-billing/checkout"
              body={{ kind: "topup", key: EDITOR_PASS.key, placement: "editor_paywall", ...(adId ? { returnAdId: adId } : {}) }}
              label={`Get the editor pass for ${usd(EDITOR_PASS_PRICE_CENTS)}`}
            />
          </div>
        )}
        <Button asChild variant={forSale ? "outline" : "default"} className="sm:w-40">
          <Link href="/ads/billing">See plans</Link>
        </Button>
      </div>
    </section>
  );
}
