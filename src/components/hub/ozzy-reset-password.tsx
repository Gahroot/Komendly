"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { AuthCard } from "@/components/testimonials/auth-card";
import { PasswordField } from "@/components/hub/auth-fields";
import { AdsApiError, postJson } from "@/lib/ads/run-client";
import { ADS_HOME, validateReset } from "@/lib/ads/auth-flow";
import { PASSWORD_HINT, passwordProblem } from "@/lib/ads/password-rules";
import { RESET_LINK_DEAD_MESSAGE, RESET_UNAVAILABLE_MESSAGE } from "@/lib/ads/password-reset-text";

export const RESET_DONE_TEXT = "Password changed. You're signed in.";

type Stage = "form" | "done" | "dead" | "unavailable";

/**
 * /ads/reset-password: choose a new password (typed twice), get signed in. `status` comes from the server
 * page: "ok" shows the form, "dead" the expired / already-used message, "unavailable" says reset is off right now.
 */
export function OzzyResetPassword({ status }: { status: "ok" | "dead" | "unavailable" }) {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>(status === "ok" ? "form" : status);
  const [values, setValues] = useState({ password: "", confirm: "" });
  const [touched, setTouched] = useState({ password: false, confirm: false });
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const errors = validateReset(values, { passwordProblem });
  const shown = { password: touched.password ? errors.password : undefined, confirm: touched.confirm ? errors.confirm : undefined };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setTouched({ password: true, confirm: true });
    if (errors.password || errors.confirm) return;
    setBusy(true);
    setFormError(null);
    try {
      await postJson("/api/ads/auth/reset", { password: values.password });
      setStage("done");
      router.refresh();
    } catch (err) {
      const e2 = err instanceof AdsApiError ? err : null;
      if (e2?.code === "invalid_token" || e2?.code === "expired_token") setStage("dead");
      else if (e2?.code === "reset_unavailable") setStage("unavailable");
      else if (e2?.status === 429 || e2?.code === "weak_password") setFormError(e2.message);
      else setFormError(e2 ? "Something went wrong on our side. Please try again." : "We couldn't connect. Check your internet and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (stage === "done") {
    return (
      <AuthCard title="All set" description={RESET_DONE_TEXT} mood={{ form: "classic", expression: "happy", motion: "wave", line: "Welcome back!" }}>
        <Link href={ADS_HOME} className="spellbar__cta inline-flex h-12 w-full items-center justify-center rounded-2xl text-base font-semibold">Go to my ads</Link>
      </AuthCard>
    );
  }
  if (stage === "dead") {
    return (
      <AuthCard title="This link won't work" description={RESET_LINK_DEAD_MESSAGE} mood={{ form: "classic", expression: "confused", motion: "think" }}>
        <div className="space-y-3 text-center">
          <Link href="/ads/forgot-password" className="spellbar__cta inline-flex h-12 w-full items-center justify-center rounded-2xl text-base font-semibold">Send a new link</Link>
          <Link href="/ads/login" className="inline-flex min-h-11 items-center text-sm font-medium text-[var(--studio-gold)] underline-offset-2 hover:underline">Back to sign in</Link>
        </div>
      </AuthCard>
    );
  }
  if (stage === "unavailable") {
    return (
      <AuthCard title="Password reset is paused" description={RESET_UNAVAILABLE_MESSAGE} mood={{ form: "classic", expression: "confused", motion: "think" }}>
        <div className="text-center">
          <Link href="/ads/login" className="inline-flex min-h-11 items-center text-sm font-medium text-[var(--studio-gold)] underline-offset-2 hover:underline">Back to sign in</Link>
        </div>
      </AuthCard>
    );
  }

  const hasError = Boolean(shown.password || shown.confirm || formError);
  return (
    <AuthCard
      title="Choose a new password"
      description="Pick something you'll remember. You'll be signed in right after."
      mood={hasError ? { form: "classic", expression: "confused", motion: "think" } : { form: "classic", expression: "happy", motion: "wave", line: "Nearly there!" }}
    >
      <form onSubmit={submit} noValidate className="space-y-4">
        <PasswordField
          id="password"
          label="New password"
          required
          hint={PASSWORD_HINT}
          autoComplete="new-password"
          value={values.password}
          onChange={(e) => setValues({ ...values, password: e.target.value })}
          onBlur={() => setTouched((t) => ({ ...t, password: true }))}
          error={shown.password}
          disabled={busy}
        />
        <PasswordField
          id="confirm"
          label="Type it again"
          required
          autoComplete="new-password"
          value={values.confirm}
          onChange={(e) => setValues({ ...values, confirm: e.target.value })}
          onBlur={() => setTouched((t) => ({ ...t, confirm: true }))}
          error={shown.confirm}
          disabled={busy}
        />
        {formError ? <p role="alert" className="text-sm text-[oklch(0.86_0.1_25)]">{formError}</p> : null}
        <button type="submit" disabled={busy} className="spellbar__cta inline-flex h-12 w-full items-center justify-center rounded-2xl text-base font-semibold disabled:opacity-70">
          {busy ? <Loader2 aria-hidden className="mr-2 size-5 animate-spin" /> : null}
          Save new password
        </button>
      </form>
    </AuthCard>
  );
}
