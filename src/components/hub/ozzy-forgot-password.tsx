"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { AuthCard } from "@/components/testimonials/auth-card";
import { TextField } from "@/components/hub/auth-fields";
import { AdsApiError, postJson } from "@/lib/ads/run-client";
import { RESEND_AFTER_SECONDS, emailProblem } from "@/lib/ads/auth-flow";

export const FORGOT_SENT_TEXT = "If that email has an account, we sent a link. It works for 1 hour.";

/** /ads/forgot-password: one field, one button. The answer is the same for every email (nobody learns who has an account). */
export function OzzyForgotPassword({ defaultEmail = "" }: { defaultEmail?: string }) {
  const [email, setEmail] = useState(defaultEmail);
  const [error, setError] = useState<{ email?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const id = window.setTimeout(() => setWait((w) => w - 1), 1000);
    return () => window.clearTimeout(id);
  }, [wait]);

  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy) return;
    const problem = emailProblem(email);
    if (problem) {
      setError({ email: problem });
      return;
    }
    setBusy(true);
    setError({});
    try {
      await postJson("/api/ads/auth/forgot", { email: email.trim() });
      setSent(true);
      setWait(RESEND_AFTER_SECONDS);
    } catch (err) {
      const status = err instanceof AdsApiError ? err.status : 0;
      setError({
        form:
          status === 429 || status === 503
            ? (err as AdsApiError).message
            : status === 400
            ? "That email doesn't look right. Check it and try again."
            : status === 0
            ? "We couldn't connect. Check your internet and try again."
            : "Something went wrong on our side. Please try again.",
      });
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <AuthCard title="Check your email" description={FORGOT_SENT_TEXT} mood={{ form: "classic", expression: "happy", motion: "wave", line: "On its way!" }}>
        <div className="space-y-3 text-center">
          <p className="text-sm text-muted-foreground">Can&apos;t find it? Look in your spam folder.</p>
          {error.form ? <p role="alert" className="text-sm text-[oklch(0.86_0.1_25)]">{error.form}</p> : null}
          <button
            type="button"
            onClick={() => void send()}
            disabled={busy || wait > 0}
            className="inline-flex h-12 w-full items-center justify-center rounded-2xl border border-input text-base font-medium text-foreground disabled:opacity-60"
          >
            {busy ? <Loader2 aria-hidden className="mr-2 size-5 animate-spin" /> : null}
            {wait > 0 ? `Send again in ${wait}s` : "Send again"}
          </button>
          <Link href="/ads/login" className="inline-flex min-h-11 items-center text-sm font-medium text-[var(--studio-gold)] underline-offset-2 hover:underline">Back to sign in</Link>
        </div>
      </AuthCard>
    );
  }

  const hasError = Boolean(error.email || error.form);
  return (
    <AuthCard
      title="Forgot your password?"
      description="Enter your email and we'll send you a link to choose a new one."
      mood={hasError ? { form: "classic", expression: "confused", motion: "think" } : { form: "classic", expression: "happy", motion: "wave", line: "No worries!" }}
    >
      <form onSubmit={send} noValidate className="space-y-4">
        <TextField id="email" label="Email" type="email" autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} required value={email} onChange={(e) => setEmail(e.target.value)} error={error.email} disabled={busy} />
        {error.form ? <p role="alert" className="text-sm text-[oklch(0.86_0.1_25)]">{error.form}</p> : null}
        <button type="submit" disabled={busy} className="spellbar__cta inline-flex h-12 w-full items-center justify-center rounded-2xl text-base font-semibold disabled:opacity-70">
          {busy ? <Loader2 aria-hidden className="mr-2 size-5 animate-spin" /> : null}
          Send reset link
        </button>
        <p className="text-center text-sm text-muted-foreground">
          <Link href="/ads/login" className="inline-flex min-h-11 items-center font-medium text-[var(--studio-gold)] underline-offset-2 hover:underline">Back to sign in</Link>
        </p>
      </form>
    </AuthCard>
  );
}
