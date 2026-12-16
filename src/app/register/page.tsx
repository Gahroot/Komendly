"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { SiteHeader } from "@/components/site-header";
import { AuthCard, AuthField } from "@/components/testimonials/auth-card";
import type { OzzyMood } from "@/components/testimonials/ozzy-perch";
import { track } from "@/lib/analytics/track";
import { getPlan, isPlanForSale, type AdsPlanKey } from "@/lib/ads/billing-config";
import { formatCents } from "@/lib/ads/billing-format";
import { planCheckoutPath } from "@/lib/ads/plan-checkout";
import { FIRST_VIDEO_OFFER, formatUsd, GUARANTEE, VIDEO_PACK_OFFER, videosLabel } from "@/lib/first-video-offer";
import { TESTIMONIALS_PER_MONTH, testimonialMonthlyPlans } from "@/lib/hub/money-model";
import { startFirstVideoCheckout } from "@/lib/testimonial-checkout";
import { loadDraft, type TestimonialDraft } from "@/lib/testimonial-draft";
import { OzzyAuth } from "@/components/hub/ozzy-auth";

const LEGACY_PLAN_KEYS = ["starter", "pro", "enterprise"] as const;

function RegisterContent() {
  const router = useRouter();
  const params = useSearchParams();
  const rawPlan = params.get("plan");
  const legacyPlan = LEGACY_PLAN_KEYS.find((k) => k === rawPlan);
  const livePlan = rawPlan && isPlanForSale(rawPlan) ? getPlan(rawPlan) : null;
  const flow = params.get("flow");
  const isVideoPack = flow === "video_pack";
  const yearly = params.get("billing") === "yearly";
  const [draft, setDraft] = useState<TestimonialDraft | null>(null);
  const [signedInUser, setSignedInUser] = useState<{ id: string; email: string } | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<"form" | "account" | "checkout">("form");

  useEffect(() => {
    if (livePlan) {
      router.replace(planCheckoutPath(livePlan.key, yearly));
    }
  }, [livePlan, yearly, router]);

  useEffect(() => {
    const d = loadDraft();
    // localStorage is client-only: read the draft after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDraft(d);
    track("signup_view", {
      product: "testimonials",
      flow: legacyPlan ? "legacy_plan" : livePlan ? "ozzy_plan" : isVideoPack ? "video_pack" : d || flow === "first_video" ? "first_video" : "direct",
    });
  }, [legacyPlan, livePlan, isVideoPack, flow]);

  useEffect(() => {
    if (legacyPlan || livePlan || (params.get("next") || (!draft && flow !== "first_video" && flow !== "video_pack"))) return;
    const ac = new AbortController();
    fetch("/api/auth/me", { signal: ac.signal })
      .then((r) => (r.ok ? (r.json() as Promise<{ user?: { id: string; email: string } }>) : null))
      .then((d) => {
        if (d?.user?.id && d.user.email) setSignedInUser({ id: d.user.id, email: d.user.email });
      })
      .catch(() => undefined);
    return () => ac.abort();
  }, [legacyPlan, livePlan, params, draft, flow]);

  const activeOffer = isVideoPack ? VIDEO_PACK_OFFER : FIRST_VIDEO_OFFER;
  const mood: OzzyMood =
    step === "checkout"
      ? { form: "creator", expression: "excited", motion: "hop", line: "Off to checkout. Back in a tick!" }
      : error
        ? { form: "classic", expression: "confused", motion: "think" }
        : draft
          ? { form: "joyful", expression: "happy", motion: "wave", line: "Got your review safe. Nearly there!" }
          : { form: "classic", expression: "happy", motion: "wave" };

  async function openPackCheckout(offerKey: string, priceCents: number): Promise<string | null> {
    try {
      const r = await fetch("/api/stripe/credits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ offer: offerKey }),
      });
      const c = (await r.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!r.ok || !c.url) return c.error || "Couldn't open checkout. Please try again.";
      track("begin_checkout", { product: "testimonials", offer: offerKey, value: priceCents / 100, currency: "USD" });
      window.location.assign(c.url);
      return null;
    } catch {
      return "Couldn't reach checkout. Check your connection and try again.";
    }
  }

  async function continueSignedIn() {
    setError(null);
    setStep("checkout");
    const err = await openPackCheckout(activeOffer.key, activeOffer.priceCents);
    if (err) {
      setError(err);
      setStep("form");
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError("Use at least 8 characters for your password.");
      return;
    }
    setStep("account");
    try {
      // One sign-up for every app: the ads endpoint records attribution, referrals, Studio invites and email verification.
      const res = await fetch("/api/ads/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password, ...(params.get("ref") ? { ref: params.get("ref") } : {}) }),
      });
      const err = (await res.clone().json().catch(() => ({}))) as { error?: string | { message?: string }; message?: string };
      const me = res.ok ? ((await (await fetch("/api/auth/me")).json().catch(() => ({}))) as { user?: { id: string; email: string } }) : {};
      const user = me.user;
      if (!res.ok || !user) {
        const msg = typeof err.error === "string" ? err.error : err.error?.message ?? err.message;
        setError(msg || "We couldn't create your account. Please try again.");
        setStep("form");
        return;
      }
      track("sign_up", { product: "testimonials", method: "email", flow: isVideoPack ? "video_pack" : "first_video" });
      setStep("checkout");

      if (isVideoPack) {
        const checkoutErr = await openPackCheckout(VIDEO_PACK_OFFER.key, VIDEO_PACK_OFFER.priceCents);
        if (!checkoutErr) return;
      } else {
        const started = await startFirstVideoCheckout(user.id, user.email);
        if (started.ok) return;
      }
      // Fallback after account creation: send straight to testimonial billing (never /dashboard -> /ads/app).
      router.push("/dashboard/billing");
    } catch {
      setError("Something went wrong. Please try again.");
      setStep("form");
    }
  }

  const busy = step !== "form";
  if (livePlan) {
    return (
      <div className="min-h-screen text-foreground">
        <SiteHeader cta={false} />
        <AuthCard
          title={`Ozzy ${livePlan.name}`}
          description={`Taking you to signup and checkout for ${livePlan.name} (${formatCents(livePlan.priceCents)}/month).`}
          mood={{ form: "creator", expression: "excited", motion: "hop" }}
        >
          <Link href={planCheckoutPath(livePlan.key, yearly)} className="spellbar__cta inline-flex h-12 w-full items-center justify-center rounded-2xl text-base font-semibold">
            Continue to Ozzy {livePlan.name}
          </Link>
        </AuthCard>
      </div>
    );
  }

  if (legacyPlan) {
    const monthlyPlans = testimonialMonthlyPlans()
      .map((k) => ({ key: k, tier: getPlan(k), videos: TESTIMONIALS_PER_MONTH[k] }))
      .filter((x): x is { key: AdsPlanKey; tier: NonNullable<ReturnType<typeof getPlan>>; videos: number } => Boolean(x.tier));
    return (
      <div className="min-h-screen text-foreground">
        <SiteHeader cta={false} />
        <AuthCard
          title="Our monthly video plans moved"
          description="Pick a one-off pack with no subscription, or get monthly videos plus all Ozzy ad apps."
          mood={{ form: "classic", expression: "happy", motion: "wave", line: "These options work straight away." }}
        >
          <div className="space-y-3">
            <Link href="/register?flow=first_video" className="spellbar__cta inline-flex h-12 w-full items-center justify-center rounded-2xl px-5 text-base font-semibold">
              Start with {FIRST_VIDEO_OFFER.name}: {formatUsd(FIRST_VIDEO_OFFER.priceCents)} once
            </Link>
            <Link href="/register?flow=video_pack" className="inline-flex h-12 w-full items-center justify-center rounded-2xl border border-border px-5 text-sm font-semibold text-foreground transition-colors hover:bg-accent">
              Get {VIDEO_PACK_OFFER.name}: {formatUsd(VIDEO_PACK_OFFER.priceCents)} once
            </Link>
            {monthlyPlans.map((m) => (
              <Link key={m.key} href={planCheckoutPath(m.key, yearly)} className="inline-flex h-12 w-full items-center justify-center rounded-2xl border border-border px-5 text-sm font-semibold text-foreground transition-colors hover:bg-accent">
                Ozzy {m.tier.name}: {formatCents(m.tier.priceCents)}/mo ({videosLabel(m.videos)}/mo)
              </Link>
            ))}
            <p className="pt-2 text-center text-xs text-muted-foreground">
              <Link href="/pricing#testimonial-packs" className="underline underline-offset-2 hover:text-foreground">Compare all plans and packs</Link>
            </p>
          </div>
        </AuthCard>
      </div>
    );
  }

  // A same-origin ?next (e.g. /studio?remix=...) always wins over a saved testimonial draft.
  if (params.get("next") || (!draft && flow !== "first_video" && flow !== "video_pack")) return <div className="min-h-screen text-foreground"><SiteHeader cta={false} /><OzzyAuth mode="signup" fallback="/ads/app" /></div>;
  const loginHref = "/login";

  return (
    <div className="min-h-screen text-foreground">
      <SiteHeader cta={false} />
      <AuthCard
        title={signedInUser ? `Ready for your ${activeOffer.name}` : "One quick step"}
        description={
          signedInUser ? (
            <>Signed in as {signedInUser.email}. Pay {formatUsd(activeOffer.priceCents)} once for {videosLabel(activeOffer.minutes)}{draft && !isVideoPack ? " and we start filming your review" : ""}.</>
          ) : isVideoPack ? (
            <>Create your account, then pay {formatUsd(VIDEO_PACK_OFFER.priceCents)} once for {videosLabel(VIDEO_PACK_OFFER.minutes)} (never expire).</>
          ) : (
            <>Create your account, then pay {formatUsd(FIRST_VIDEO_OFFER.priceCents)} once and we start filming{draft ? " your review" : ""}.</>
          )
        }
        mood={mood}
        error={error}
        aside={
          draft && !isVideoPack ? (
            <div className="rounded-2xl border border-border bg-[oklch(0.2_0.07_295/0.5)] p-4">
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">Your review</p>
              <p className="mt-2 line-clamp-3 text-sm italic text-foreground/90">&ldquo;{draft.reviewText}&rdquo;</p>
              <p className="mt-2 text-xs text-muted-foreground">{draft.length}s video · {draft.gender === "any" ? "best-match presenter" : draft.gender === "female" ? "female presenter" : "male presenter"} · <Link href="/testimonials#start" className="underline underline-offset-2 hover:text-foreground">edit</Link></p>
            </div>
          ) : null
        }
      >
        {signedInUser ? (
          <div className="space-y-4">
            <button type="button" onClick={() => void continueSignedIn()} disabled={busy} className="spellbar__cta inline-flex h-12 w-full items-center justify-center rounded-2xl text-base font-semibold disabled:opacity-70">
              {busy ? (<><Loader2 aria-hidden className="mr-2 size-5 animate-spin" />Opening secure checkout…</>) : `Continue to payment: ${formatUsd(activeOffer.priceCents)}`}
            </button>
            <p className="text-center text-xs text-muted-foreground">
              {isVideoPack ? "One-time payment, no subscription. Videos never expire." : `One-time payment, no subscription. ${GUARANTEE}`}
            </p>
            <p className="text-center text-sm text-muted-foreground">
              <Link href="/dashboard/billing" className="font-medium text-[var(--studio-gold)] underline-offset-2 hover:underline">Manage billing &amp; packs</Link>
            </p>
          </div>
        ) : (
          <form onSubmit={onSubmit} className="space-y-4" noValidate>
            <AuthField id="name" label="Your name" autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} disabled={busy} />
            <AuthField id="email" label="Email" type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} disabled={busy} />
            <AuthField id="password" label="Password" type="password" autoComplete="new-password" minLength={8} required hint="At least 8 characters." value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} />
            <button type="submit" disabled={busy} className="spellbar__cta inline-flex h-12 w-full items-center justify-center rounded-2xl text-base font-semibold disabled:opacity-70">
              {busy ? (<><Loader2 aria-hidden className="mr-2 size-5 animate-spin" />{step === "account" ? "Creating account…" : "Opening secure checkout…"}</>) : `Continue to payment: ${formatUsd(activeOffer.priceCents)}`}
            </button>
            <p className="text-center text-xs text-muted-foreground">
              {isVideoPack ? "One-time payment, no subscription. Videos never expire." : `One-time payment, no subscription. ${GUARANTEE}`}
            </p>
            <p className="text-center text-sm text-muted-foreground">
              Already have an account? <Link href={loginHref} className="font-medium text-[var(--studio-gold)] underline-offset-2 hover:underline">Sign in</Link>
            </p>
            <p className="text-center text-xs text-muted-foreground">
              By signing up you agree to our <Link href="/terms" className="underline underline-offset-2 hover:text-foreground">Terms</Link> and <Link href="/privacy" className="underline underline-offset-2 hover:text-foreground">Privacy Policy</Link>.
            </p>
          </form>
        )}
      </AuthCard>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="min-h-screen" />}>
      <RegisterContent />
    </Suspense>
  );
}
