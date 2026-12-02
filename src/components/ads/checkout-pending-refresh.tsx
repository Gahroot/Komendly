"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/support";

export const PENDING_TICK_MS = 3000;
/** About 60 seconds of checking (20 x 3s), then a plain "this is taking longer" line. */
export const PENDING_MAX_TRIES = 20;

/**
 * Back from Stripe but the payment is not confirmed yet: say so, and check again every ~3 seconds on its own (the page
 * re-reads Stripe each time) so the owner never has to reload by hand. `onTick` lets a page refresh its own client data too.
 */
export function CheckoutPendingRefresh({ message, onTick }: { message: string; onTick?: () => void }) {
  const router = useRouter();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (tries >= PENDING_MAX_TRIES) return;
    const t = setTimeout(() => {
      router.refresh();
      onTick?.();
      setTries((n) => n + 1);
    }, PENDING_TICK_MS);
    return () => clearTimeout(t);
  }, [tries, router, onTick]);
  const waiting = tries < PENDING_MAX_TRIES;
  return (
    <div role="status" className="space-y-1 rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
      <p>{message}</p>
      {waiting
        ? <p className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" aria-hidden />Checking again. This page updates by itself.</p>
        : <p>This is taking longer than usual. Reload in a minute, or write to <a className="text-primary underline underline-offset-4" href={SUPPORT_MAILTO}>{SUPPORT_EMAIL}</a>.</p>}
    </div>
  );
}
