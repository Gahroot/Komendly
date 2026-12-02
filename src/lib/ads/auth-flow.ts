// Where the ads front door sends people: which page, which ?next, and what each failure says. Pure (client + server).
import { ADS_SIGNUP_LANDING, safeAppNext } from "@/lib/hub/safe-next";

/** Where ads sign-up / sign-in land without a carried ?next. */
export const ADS_HOME = ADS_SIGNUP_LANDING;

/** Pages of this flow are never a place to land after signing in (it would loop or reset a fresh session). */
const AUTH_FLOW_PAGE = /^\/ads\/(forgot-password|reset-password)(\/|\?|#|$)/;

/**
 * Post-auth destination: a same-site relative path only (no `//host`, `\`, control characters or full URLs), never the
 * login/sign-up/reset pages, else `fallback`. `fallback` must itself be a safe path.
 */
export function adsSafeNext(next: string | null | undefined, fallback: string = ADS_HOME): string {
  const safe = safeAppNext(next, fallback);
  return AUTH_FLOW_PAGE.test(safe) ? fallback : safe;
}

type Params = Record<string, string | string[] | undefined>;

/**
 * A signed-out visit to /ads/start goes to sign-up, never the "Welcome back" sign-in. With a website it keeps the
 * whole start link in ?next so /ads/start?url=... runs after sign-up (or sign-in); without one it lands on /ads/app.
 */
export function signedOutStartHref(params: Params): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === "string") qs.set(key, first);
  }
  if (!qs.get("url")?.trim()) {
    const ref = qs.get("ref");
    return ref ? `/ads/signup?ref=${encodeURIComponent(ref)}` : "/ads/signup";
  }
  return `/ads/signup?next=${encodeURIComponent(`/ads/start?${qs.toString()}`)}`;
}

/** The sign-in <-> sign-up link in the ads flow: always the ads pages, with ?next (and ?ref) carried. */
export function adsAuthHref(page: "login" | "signup", carry: { next?: string | null; ref?: string | null } = {}): string {
  const qs = new URLSearchParams();
  if (carry.next && adsSafeNext(carry.next, "") !== "") qs.set("next", carry.next);
  if (carry.ref && page === "signup") qs.set("ref", carry.ref);
  const s = qs.toString();
  return s ? `/ads/${page}?${s}` : `/ads/${page}`;
}

export interface AuthFormErrors {
  name?: string;
  email?: string;
  /** The email already has an account: offer "Sign in instead" next to the field. */
  signInInstead?: boolean;
  password?: string;
  /** Not about one field (too many tries, network, server). */
  form?: string;
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Plain-words problem with an email box, or null. */
export function emailProblem(value: string): string | null {
  const email = value.trim();
  if (!email) return "Enter your email.";
  return EMAIL_SHAPE.test(email) ? null : "That email doesn't look right. Check it and try again.";
}

/** Checks before sending, in plain words. */
export function validateAuthForm(mode: "login" | "signup", values: { email: string; password: string }, rules: { passwordProblem: (p: string) => string | null }): AuthFormErrors {
  const errors: AuthFormErrors = {};
  const badEmail = emailProblem(values.email);
  if (badEmail) errors.email = badEmail;
  if (!values.password) errors.password = "Enter your password.";
  else if (mode === "signup") {
    const problem = rules.passwordProblem(values.password);
    if (problem) errors.password = problem;
  }
  return errors;
}

/** Turns a failed auth call into something a small-business owner can act on, next to the right field. */
export function friendlyAuthError(mode: "login" | "signup", err: { status?: number; code?: string; message?: string } | null | undefined): AuthFormErrors {
  const status = err?.status ?? 0;
  if (status === 401 || err?.code === "invalid_credentials") return { password: "That email and password don't match. Try again, or reset your password." };
  if (status === 409 || err?.code === "email_taken") return { email: "There's already an account with this email.", signInInstead: true };
  if (status === 429) return { form: "Too many tries. Please wait a few minutes and try again." };
  if (status === 400) return mode === "signup" ? { form: "Check your email and password, then try again." } : { form: "Enter your email and password." };
  if (status === 0) return { form: "We couldn't connect. Check your internet and try again." };
  return { form: "Something went wrong on our side. Please try again." };
}

/** The reset form: the same password rule as sign-up, and the two boxes must match. */
export function validateReset(values: { password: string; confirm: string }, rules: { passwordProblem: (p: string) => string | null }): { password?: string; confirm?: string } {
  const errors: { password?: string; confirm?: string } = {};
  if (!values.password) errors.password = "Enter a new password.";
  else {
    const problem = rules.passwordProblem(values.password);
    if (problem) errors.password = problem;
  }
  if (!values.confirm) errors.confirm = "Type your new password again.";
  else if (values.confirm !== values.password) errors.confirm = "These two don't match. Type the same password in both.";
  return errors;
}

/** Seconds before "Send again" is offered after a reset link was requested. */
export const RESEND_AFTER_SECONDS = 60;
