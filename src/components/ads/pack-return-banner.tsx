"use client";

import Link from "next/link";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CANCELED_LINE, packReturnBanner, type PackReturn } from "@/lib/ads/pack-return";
import type { CheckoutReturnState } from "@/lib/ads/plan-checkout";

/** One short note when Stripe sends the owner back: "Payment received" with the next step, or the one cancelled line. Closes with the X. */
export function PackReturnBanner({ ret, state, onClose }: { ret: PackReturn; state?: CheckoutReturnState; onClose: () => void }) {
  const close = (
    <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" onClick={onClose} aria-label="Close">
      <X className="size-4" />
    </Button>
  );
  if (ret.type === "canceled") {
    return (
      <div role="status" data-testid="pack-return" className="mb-6 flex items-center justify-between gap-3 rounded-xl border bg-card/60 px-4 py-3 text-sm">
        <p>{CANCELED_LINE}</p>
        {close}
      </div>
    );
  }
  const b = packReturnBanner(ret, state);
  return (
    <div role="status" data-testid="pack-return" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary bg-primary/10 p-4">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        {state === undefined || state === "paid" ? <Check className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden /> : null}
        <div className="min-w-0">
          <p className="font-medium">{b.headline}</p>
          {b.detail && <p className="text-sm text-muted-foreground">{b.detail}</p>}
        </div>
      </div>
      <div className="flex items-center gap-2">
        {b.action && <Button asChild size="sm"><Link href={b.action.href}>{b.action.label}</Link></Button>}
        {close}
      </div>
    </div>
  );
}
