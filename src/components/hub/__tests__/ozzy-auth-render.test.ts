// What the ads front door draws (static markup): login / sign-up / forgot / reset, their links and their copy.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }), useSearchParams: () => nav.params }));

import { OzzyAuth } from "../ozzy-auth";
import { OzzyForgotPassword, FORGOT_SENT_TEXT } from "../ozzy-forgot-password";
import { OzzyResetPassword, RESET_DONE_TEXT } from "../ozzy-reset-password";

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const text = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").replace(/\s+([.,])/g, "$1");
const hrefs = (h: string) => [...h.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, "&"));
const buttons = (h: string) => [...h.matchAll(/<button([^>]*)>/g)].map((m) => m[1]!);
const primary = (h: string) => (h.match(/spellbar__cta/g) ?? []).length;

beforeEach(() => { nav.params = new URLSearchParams(); });

describe("ads sign-in (/ads/login)", () => {
  it("has email, password with a Show password button, Forgot password?, one primary button", () => {
    const out = html(createElement(OzzyAuth, { mode: "login", ads: true }));
    expect(out).toMatch(/id="email"[^>]*autoComplete="email"|autoComplete="email"[^>]*id="email"/);
    expect(out).toContain('autoComplete="current-password"');
    expect(out).toContain('inputMode="email"');
    expect(out).toContain('type="password"');
    expect(out).toContain('aria-label="Show password"');
    expect(out).toContain("size-11"); // 44px target
    expect(hrefs(out)).toContain("/ads/forgot-password");
    expect(text(out)).toContain("Forgot password?");
    expect(primary(out)).toBe(1);
    expect(text(out)).toContain("Sign in");
  });
  it("'Create an account' goes to /ads/signup, never /register, /dashboard or the testimonials page", () => {
    const out = html(createElement(OzzyAuth, { mode: "login", ads: true }));
    const links = hrefs(out);
    expect(links).toContain("/ads/signup");
    expect(links.join(" ")).not.toMatch(/\/register|\/dashboard|testimonials/);
  });
  it("keeps ?next on that link, and drops an unsafe one", () => {
    nav.params = new URLSearchParams({ next: "/ads/start?url=joes.com&goal=auto" });
    expect(hrefs(html(createElement(OzzyAuth, { mode: "login", ads: true })))).toContain("/ads/signup?next=%2Fads%2Fstart%3Furl%3Djoes.com%26goal%3Dauto");
    nav.params = new URLSearchParams({ next: "//evil.com" });
    const links = hrefs(html(createElement(OzzyAuth, { mode: "login", ads: true })));
    expect(links).toContain("/ads/signup");
    expect(links.join(" ")).not.toContain("evil");
  });
  it("is plain words: no 'authenticate' or 'credentials'", () => {
    expect(text(html(createElement(OzzyAuth, { mode: "login", ads: true })))).not.toMatch(/authenticat|credential/i);
  });
});

describe("ads sign-up (/ads/signup)", () => {
  it("asks for email and password only, with the 8-character hint, new-password autofill and a Show password button", () => {
    const out = html(createElement(OzzyAuth, { mode: "signup", ads: true }));
    expect(out).not.toContain('id="name"');
    expect(out).toContain('autoComplete="new-password"');
    expect(out).toContain("At least 8 characters.");
    expect(out).toContain('aria-label="Show password"');
    expect(text(out)).toContain("Get your free ads");
    expect(text(out)).toContain("Paste your website next and Ozzy makes 10 ads from it. No card needed.");
    expect(primary(out)).toBe(1);
    expect(text(out)).toContain("Create my free account");
    expect(text(out)).not.toContain("Forgot password?");
  });
  it("'Sign in' goes to /ads/login with ?next carried; the pending website is named", () => {
    nav.params = new URLSearchParams({ next: "/ads/start?url=https://www.joesplumbing.com&goal=auto" });
    const out = html(createElement(OzzyAuth, { mode: "signup", ads: true }));
    expect(hrefs(out).some((h) => h.startsWith("/ads/login?next="))).toBe(true);
    expect(text(out)).toContain("Where should we send your free ads?");
    expect(text(out)).toContain("10 free ads for joesplumbing.com");
    expect(text(out)).toContain("Make my free ads");
  });
  it("keeps the legal consent line exactly as before", () => {
    const out = html(createElement(OzzyAuth, { mode: "signup", ads: true }));
    expect(text(out)).toContain("By signing up you agree to our Terms and Privacy Policy.");
    expect(hrefs(out)).toEqual(expect.arrayContaining(["/terms", "/privacy"]));
    expect(text(html(createElement(OzzyAuth, { mode: "login", ads: true })))).toContain("By signing in you agree to our Terms and Privacy Policy.");
  });
  it("does not promise leads, sales or anything unlimited", () => {
    expect(text(html(createElement(OzzyAuth, { mode: "signup", ads: true })))).not.toMatch(/unlimited|guarantee|more (leads|sales)|ROI/i);
  });
});

describe("the all-apps front door (/login, /register) still works", () => {
  it("sign-in links to /register; sign-up still asks for a name and links to /login", () => {
    expect(hrefs(html(createElement(OzzyAuth, { mode: "login" })))).toContain("/register");
    const signup = html(createElement(OzzyAuth, { mode: "signup" }));
    expect(signup).toContain('id="name"');
    expect(hrefs(signup)).toContain("/login");
    expect(text(signup)).toContain("Create your free account");
    expect(text(signup)).toContain("free ads");
    expect(text(signup)).not.toContain("videos and testimonials");
  });
  it("carries ?next to /register", () => {
    nav.params = new URLSearchParams({ next: "/studio?remix=abc" });
    expect(hrefs(html(createElement(OzzyAuth, { mode: "login" })))).toContain("/register?next=%2Fstudio%3Fremix%3Dabc");
  });
});

describe("forgot password (/ads/forgot-password)", () => {
  it("is one email field and one 'Send reset link' button, with a way back", () => {
    const out = html(createElement(OzzyForgotPassword));
    expect(text(out)).toContain("Send reset link");
    expect(out).toContain('autoComplete="email"');
    expect(out).toContain('inputMode="email"');
    expect(primary(out)).toBe(1);
    expect(hrefs(out)).toContain("/ads/login");
    expect(text(out)).not.toMatch(/authenticat|credential/i);
  });
  it("the confirmation never says whether the email has an account", () => {
    expect(FORGOT_SENT_TEXT).toBe("If that email has an account, we sent a link. It works for 1 hour.");
  });
});

describe("reset password (/ads/reset-password)", () => {
  it("live link: new password + confirm with Show password buttons, new-password autofill, one primary button", () => {
    const out = html(createElement(OzzyResetPassword, { status: "ok" }));
    expect((out.match(/aria-label="Show password"/g) ?? []).length).toBe(2);
    expect((out.match(/autoComplete="new-password"/g) ?? []).length).toBe(2);
    expect(out).toContain("At least 8 characters.");
    expect(text(out)).toContain("Save new password");
    expect(primary(out)).toBe(1);
    for (const b of buttons(out).filter((b) => b.includes("Show password"))) expect(b).toContain('type="button"');
  });
  it("dead link: says it expired or was already used and offers a new link", () => {
    const out = html(createElement(OzzyResetPassword, { status: "dead" }));
    expect(text(out)).toContain("This link has expired or was already used. Send a new link.");
    expect(hrefs(out)).toContain("/ads/forgot-password");
    expect(text(out)).toContain("Send a new link");
    expect(out).not.toContain('type="password"');
    expect(primary(out)).toBe(1);
  });
  it("reset switched off: plain message, no form", () => {
    const out = html(createElement(OzzyResetPassword, { status: "unavailable" }));
    expect(text(out)).toContain("Password reset isn't available right now. Please try again later.");
    expect(out).not.toContain('type="password"');
  });
  it("the success words, and where the button goes", () => {
    expect(RESET_DONE_TEXT).toBe("Password changed. You're signed in.");
  });
});

describe("browser pages stay free of node-only code", () => {
  it("the reset page imports its messages from the pure text file, never from password-reset.ts (which uses node:crypto and would break the client build)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const src = readFileSync(join(__dirname, "../ozzy-reset-password.tsx"), "utf8");
    expect(src).toContain('"@/lib/ads/password-reset-text"');
    expect(src).not.toMatch(/from "@\/lib\/ads\/password-reset"/);
    expect(readFileSync(join(__dirname, "../../../lib/ads/password-reset-text.ts"), "utf8")).not.toMatch(/^import /m);
  });
});
