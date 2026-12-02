"use client";

import { useState } from "react";
import { useSWRConfig } from "swr";
import { toast } from "sonner";
import { GIFT_UNVERIFIED } from "./gift-model";

/**
 * Shown where a gift can't be sent yet because the email isn't confirmed. Says why, and puts the one fix right there:
 * a button that sends the confirmation email again. Downloads are never gated on this, only sending a gift.
 */
export function GiftVerifyPrompt({ className = "glass rounded-3xl p-5 text-sm text-muted-foreground", state = "unverified" }: { className?: string; state?: string }) {
  const { mutate } = useSWRConfig();
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function send() {
    setBusy(true);
    const res = await fetch("/api/auth/verify-email", { method: "POST" }).catch(() => null);
    const data = ((await res?.json().catch(() => ({}))) ?? {}) as { error?: string; alreadyVerified?: boolean };
    setBusy(false);
    if (data.alreadyVerified) {
      void mutate("/api/ads/gifts");
      return;
    }
    if (res?.ok) {
      setSent(true);
      toast.success("Sent. Check your inbox and spam.");
    } else toast.error(data.error ?? "Couldn't send the email. Try again in a minute.");
  }

  return (
    <div data-gift-state={state} className={`${className} space-y-3`}>
      <p>{GIFT_UNVERIFIED}</p>
      {sent ? <p className="text-foreground">We sent it. Open the email, tap the button, then come back here.</p> : null}
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="button" onClick={() => void send()} disabled={busy} className="spellbar__cta inline-flex h-12 items-center justify-center rounded-xl px-5 font-semibold disabled:opacity-70">
          {busy ? "Sending…" : sent ? "Send it again" : "Send me the confirmation email"}
        </button>
        {sent ? (
          <button type="button" onClick={() => void mutate("/api/ads/gifts")} className="inline-flex min-h-12 items-center justify-center rounded-xl border border-border px-5 font-medium text-foreground">I confirmed it</button>
        ) : null}
      </div>
    </div>
  );
}
