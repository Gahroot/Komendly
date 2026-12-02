// Where the ads front door sends people: the signed-out /ads/start fork, ?next safety, sign-in <-> sign-up links, error words.
import { describe, expect, it } from "vitest";
import { ADS_HOME, adsAuthHref, adsSafeNext, emailProblem, friendlyAuthError, signedOutStartHref, validateAuthForm, validateReset } from "../auth-flow";
import { passwordProblem } from "../password-rules";

const nextOf = (href: string) => new URL(href, "https://www.komendly.com").searchParams.get("next");

describe("signed-out /ads/start", () => {
  it("with a website goes to ads sign-up and keeps the whole start link in ?next", () => {
    const href = signedOutStartHref({ url: "https://www.joesplumbing.com/x?a=1&b=2", goal: "auto" });
    expect(href.startsWith("/ads/signup?next=")).toBe(true);
    expect(nextOf(href)).toBe("/ads/start?url=https%3A%2F%2Fwww.joesplumbing.com%2Fx%3Fa%3D1%26b%3D2&goal=auto");
    // What the form does with it: still a safe /ads/start path, and the url comes back intact.
    const next = adsSafeNext(nextOf(href));
    expect(new URL(next, "https://www.komendly.com").searchParams.get("url")).toBe("https://www.joesplumbing.com/x?a=1&b=2");
  });
  it("never goes to /login, /register or /dashboard", () => {
    for (const p of [{}, { url: "joes.com" }, { url: "" }, { goal: "auto" }]) expect(signedOutStartHref(p)).toMatch(/^\/ads\/signup/);
  });
  it("without a website goes to plain sign-up (which lands on /ads/app); ?ref= survives", () => {
    expect(signedOutStartHref({})).toBe("/ads/signup");
    expect(signedOutStartHref({ url: "  " })).toBe("/ads/signup");
    expect(signedOutStartHref({ ref: "friend1" })).toBe("/ads/signup?ref=friend1");
  });
  it("takes the first value of a repeated param and ignores missing ones", () => {
    expect(nextOf(signedOutStartHref({ url: ["a.com", "b.com"], goal: undefined }))).toBe("/ads/start?url=a.com");
  });
});

describe("adsSafeNext (no open redirects)", () => {
  it("keeps same-site paths", () => {
    expect(adsSafeNext("/ads/start?url=x.com&goal=auto")).toBe("/ads/start?url=x.com&goal=auto");
    expect(adsSafeNext("/ads/runs/r1#launch-guide")).toBe("/ads/runs/r1#launch-guide");
    expect(adsSafeNext("/studio?remix=https%3A%2F%2Fad.test")).toBe("/studio?remix=https%3A%2F%2Fad.test");
  });
  it("lands on /ads/app without one", () => {
    expect(ADS_HOME).toBe("/ads/app");
    expect(adsSafeNext(null)).toBe("/ads/app");
    expect(adsSafeNext(undefined)).toBe("/ads/app");
    expect(adsSafeNext("")).toBe("/ads/app");
  });
  it("refuses off-site and tricky targets", () => {
    for (const bad of ["//evil.com", "///evil.com/x", "https://evil.com", "http://evil.com/ads/app", "javascript:alert(1)", "/\\evil.com", "\\\\evil.com", "/\t/evil.com", "/\n/evil.com", "/%0d%0a\r\nSet-Cookie:x", "evil.com", "ads/app", "data:text/html,x"]) {
      expect(adsSafeNext(bad), bad).toBe("/ads/app");
    }
  });
  it("never bounces back into the sign-in, sign-up or reset pages", () => {
    for (const loop of ["/ads/login", "/ads/login?next=/x", "/ads/signup", "/login", "/register", "/ads/forgot-password", "/ads/reset-password?token=abc"]) {
      expect(adsSafeNext(loop), loop).toBe("/ads/app");
    }
  });
  it("uses the fallback it is given", () => {
    expect(adsSafeNext("//evil.com", "/ads/billing")).toBe("/ads/billing");
  });
});

describe("sign-in <-> sign-up links stay in the ads flow", () => {
  it("carries ?next and never points at /register, /login or /dashboard", () => {
    const toSignup = adsAuthHref("signup", { next: "/ads/start?url=joes.com" });
    expect(toSignup.startsWith("/ads/signup?next=")).toBe(true);
    expect(nextOf(toSignup)).toBe("/ads/start?url=joes.com");
    expect(adsAuthHref("login", { next: "/ads/start?url=joes.com" }).startsWith("/ads/login?next=")).toBe(true);
    for (const href of [toSignup, adsAuthHref("login"), adsAuthHref("signup")]) expect(href).not.toMatch(/\/register|^\/login|dashboard/);
  });
  it("has no query when there is nothing to carry, and drops an unsafe next", () => {
    expect(adsAuthHref("signup")).toBe("/ads/signup");
    expect(adsAuthHref("login")).toBe("/ads/login");
    expect(adsAuthHref("signup", { next: "//evil.com" })).toBe("/ads/signup");
    expect(adsAuthHref("login", { next: "/ads/login" })).toBe("/ads/login");
  });
  it("carries ?ref to sign-up only", () => {
    expect(adsAuthHref("signup", { ref: "abc" })).toBe("/ads/signup?ref=abc");
    expect(adsAuthHref("login", { ref: "abc" })).toBe("/ads/login");
  });
});

describe("plain-words form errors", () => {
  it("checks the email shape", () => {
    expect(emailProblem("")).toBe("Enter your email.");
    expect(emailProblem("joe@")).toMatch(/doesn't look right/);
    expect(emailProblem(" joe@shop.com ")).toBeNull();
  });
  it("sign-up enforces the sign-up password rule; sign-in only needs a password", () => {
    const rules = { passwordProblem };
    expect(validateAuthForm("signup", { email: "a@b.co", password: "short" }, rules).password).toBe("Use at least 8 characters.");
    expect(validateAuthForm("signup", { email: "a@b.co", password: "long enough" }, rules)).toEqual({});
    expect(validateAuthForm("login", { email: "a@b.co", password: "x" }, rules)).toEqual({});
    expect(validateAuthForm("login", { email: "a@b.co", password: "" }, rules).password).toBe("Enter your password.");
  });
  it("puts each failure next to the right field, without jargon", () => {
    expect(friendlyAuthError("login", { status: 401, code: "invalid_credentials" }).password).toMatch(/don't match.*reset your password/);
    expect(friendlyAuthError("signup", { status: 409, code: "email_taken" })).toMatchObject({ email: expect.stringMatching(/already an account/), signInInstead: true });
    expect(friendlyAuthError("login", { status: 429 }).form).toMatch(/wait a few minutes/);
    expect(friendlyAuthError("login", { status: 0 }).form).toMatch(/internet/);
    expect(friendlyAuthError("signup", { status: 500 }).form).toMatch(/our side/);
    const all = JSON.stringify([401, 409, 429, 0, 500, 400].map((status) => friendlyAuthError("signup", { status })));
    expect(all).not.toMatch(/authenticat|credential|unauthori/i);
  });
  it("the reset form needs the same new password twice", () => {
    expect(validateReset({ password: "", confirm: "" }, { passwordProblem })).toEqual({ password: "Enter a new password.", confirm: "Type your new password again." });
    expect(validateReset({ password: "short", confirm: "short" }, { passwordProblem }).password).toBe("Use at least 8 characters.");
    expect(validateReset({ password: "long enough", confirm: "long enougH" }, { passwordProblem }).confirm).toMatch(/don't match/);
    expect(validateReset({ password: "long enough", confirm: "long enough" }, { passwordProblem })).toEqual({});
  });
});
