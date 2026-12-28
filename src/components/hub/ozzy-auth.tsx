"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { AuthCard } from "@/components/testimonials/auth-card";
import { PasswordField, TextField } from "@/components/hub/auth-fields";
import { TrackOnMount } from "@/components/analytics/track-on-mount";
import { AdsApiError, postJson } from "@/lib/ads/run-client";
import { track } from "@/lib/analytics/track";
import { ADS_HOME, adsAuthHref, adsSafeNext, friendlyAuthError, validateAuthForm, type AuthFormErrors } from "@/lib/ads/auth-flow";
import { PASSWORD_HINT, passwordProblem } from "@/lib/ads/password-rules";
import { safeAppNext } from "@/lib/hub/safe-next";
import { isCheckPayNext } from "@/lib/ads/ozzy-check";
import { pendingRunDomain } from "@/lib/ads/url-submit";
import { loadDraft } from "@/lib/testimonial-draft";
import { FREE_TRIAL_ADS } from "@/lib/ads/bonus-access";

/**
 * The one Ozzy front door (/login, /register, /ads/login, /ads/signup).
 * Uses the ads auth API: signup records first-touch attribution, referrals, the Studio invite cookie and sends
 * the verification email. Lands on ?next (same-site paths only) or `fallback`.
 * `ads`: the ads flow (/ads/login, /ads/signup): sign-in <-> sign-up links stay on the ads pages, no name field,
 * and with no ?next everyone lands on /ads/app. Without it (/login, /register) it is the all-apps hub: /register, /dashboard.
 */
export function OzzyAuth({ mode, ads = false, referrerName, freeStatic = FREE_TRIAL_ADS, defaultEmail, giftFor, fallback }: { mode: "login" | "signup"; ads?: boolean; referrerName?: string; freeStatic?: number; /** Kly prospects: the address we emailed. */ defaultEmail?: string; /** Kly prospects: their business name. */ giftFor?: string; /** Where to land without ?next. */ fallback?: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const rawNext = params.get("next") ?? params.get("redirect");
  const landing = ads ? adsSafeNext(fallback, ADS_HOME) : safeAppNext(fallback);
  const next = ads ? adsSafeNext(rawNext, landing) : safeAppNext(rawNext, landing);
  const ref = params.get("ref");
  const [form, setForm] = useState({ name: "", email: defaultEmail ?? "", password: "" });
  const [errors, setErrors] = useState<AuthFormErrors>({});
  const [busy, setBusy] = useState(false);
  const isSignup = mode === "signup";
  const askName = isSignup && !ads;
  // Came from a "paste your website" form (e.g. the /free-ads Meta landing): ask only for what delivers the ads.
  const site = isSignup && !giftFor && !referrerName ? pendingRunDomain(next) : null;
  // Said yes to Ozzy at the end of his ad check: this is the step before paying, so no "free, no card" words here.
  const paying = isSignup && ads && isCheckPayNext(next);
  const hasError = Boolean(errors.name || errors.email || errors.password || errors.form);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const problems = validateAuthForm(mode, form, { passwordProblem });
    if (askName && !form.name.trim()) problems.name = "Enter your name.";
    if (problems.name || problems.email || problems.password || problems.form) {
      setErrors(problems);
      return;
    }
    setBusy(true);
    setErrors({});
    try {
      await postJson(`/api/ads/auth/${mode}`, isSignup ? { ...form, email: form.email.trim(), ...(ref ? { ref } : {}) } : { email: form.email.trim(), password: form.password });
      track(isSignup ? "sign_up" : "login", { method: "email", has_pending_run: next.startsWith("/ads/start") });
      // A testimonial review drafted on /testimonials before signing in resumes in the create flow (hub only).
      const hasNext = Boolean(rawNext);
      // The browser keeps a link's #fragment (e.g. #launch-guide) through the login redirect: carry it on to ?next.
      const hash = !next.includes("#") && typeof window !== "undefined" ? window.location.hash : "";
      router.push(!ads && !hasNext && !isSignup && loadDraft() ? "/dashboard/create-fal?from=draft" : `${next}${hash}`);
      router.refresh();
    } catch (err) {
      setErrors(friendlyAuthError(mode, err instanceof AdsApiError ? err : { status: 0 }));
      setBusy(false);
    }
  }

  // Hub: /login <-> /register (testimonials sign-up). Ads: /ads/login <-> /ads/signup, with the same ?next carried.
  const carried = rawNext && next !== landing ? next : null;
  const hubQuery = rawNext || fallback ? `?next=${encodeURIComponent(next)}` : "";
  const other = ads ? adsAuthHref(isSignup ? "login" : "signup", { next: carried, ref }) : isSignup ? `/login${hubQuery}` : `/register${hubQuery}`;
  const title = isSignup
    ? paying
      ? "First, your account"
      : site
      ? "Where should we send your free ads?"
      : giftFor
      ? `Your free ads for ${giftFor}`
      : referrerName
      ? `${referrerName} sent you free ads`
      : ads
      ? "Get your free ads"
      : "Create your free account"
    : "Welcome back";
  const description = isSignup
    ? paying
      ? "Pick a password so you can get back to your ads. Payment is the next step."
      : site
      ? `${freeStatic} free ads for ${site}. We'll email you when they're ready. No card needed.`
      : giftFor
      ? `${freeStatic} more free ads from your website. Your gifted ads are already waiting inside. No card needed.`
      : referrerName
      ? `${freeStatic} free ads from your website. No card needed.`
      : ads
      ? `Paste your website next and Ozzy makes ${freeStatic} ads from it. No card needed.`
      : `Ozzy makes ads from your website. Paste it next and get ${freeStatic} free ads. No card needed.`
    : params.get("verified") === "1"
      ? "Your email is confirmed. Sign in and Ozzy will get cracking."
      : ads
      ? "Sign in to see your ads."
      : "Sign in to Ozzy: your ads, videos and testimonials in one place.";

  return (
    <AuthCard
      title={title}
      description={description}
      mood={hasError ? { form: "classic", expression: "confused", motion: "think" } : { form: "classic", expression: "happy", motion: "wave", line: isSignup ? "G'day! I'm Ozzy." : "G'day again!" }}
    >
      {isSignup ? <TrackOnMount event="signup_view" params={{ has_pending_run: next.startsWith("/ads/start") }} /> : null}
      <form onSubmit={submit} noValidate className="space-y-4">
        {askName ? <TextField id="name" label="Your name" autoComplete="name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} error={errors.name} disabled={busy} /> : null}
        <TextField
          id="email"
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          required
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
          error={errors.email}
          disabled={busy}
        />
        {errors.signInInstead ? (
          <p className="-mt-2 text-sm"><Link href={other} className="inline-flex min-h-11 items-center font-medium text-[var(--studio-gold)] underline-offset-2 hover:underline">Sign in instead</Link></p>
        ) : null}
        <PasswordField
          id="password"
          label="Password"
          required
          hint={isSignup ? PASSWORD_HINT : undefined}
          autoComplete={isSignup ? "new-password" : "current-password"}
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
          error={errors.password}
          disabled={busy}
          action={
            isSignup ? null : (
              <Link href="/ads/forgot-password" className="-my-3 inline-flex min-h-11 items-center text-sm font-medium text-[var(--studio-gold)] underline-offset-2 hover:underline">
                Forgot password?
              </Link>
            )
          }
        />
        {errors.form ? <p role="alert" className="text-sm text-[oklch(0.86_0.1_25)]">{errors.form}</p> : null}
        <button type="submit" disabled={busy} className="spellbar__cta inline-flex h-12 w-full items-center justify-center rounded-2xl text-base font-semibold disabled:opacity-70">
          {busy ? <Loader2 aria-hidden className="mr-2 size-5 animate-spin" /> : null}
          {isSignup ? (site ? "Make my free ads" : paying ? "Continue to payment" : "Create my free account") : "Sign in"}
        </button>
        <p className="text-center text-sm text-muted-foreground">
          {isSignup ? "Already have an account? " : "New here? "}
          <Link href={other} className="inline-flex min-h-11 items-center font-medium text-[var(--studio-gold)] underline-offset-2 hover:underline">{isSignup ? "Sign in" : "Create an account"}</Link>
        </p>
        <p className="text-center text-xs text-muted-foreground">
          By {isSignup ? "signing up" : "signing in"} you agree to our <Link className="underline underline-offset-2 hover:text-foreground" href="/terms">Terms</Link> and <Link className="underline underline-offset-2 hover:text-foreground" href="/privacy">Privacy Policy</Link>.
        </p>
      </form>
    </AuthCard>
  );
}
