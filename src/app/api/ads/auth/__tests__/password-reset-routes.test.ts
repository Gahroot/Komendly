// /api/ads/auth/forgot and /reset: same answer for every email, limits, one-hour single-use links, same password rule
// as sign-up, a session only on success. Real routes + real token code; mocked: database, mailer, rate limiter, session store.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type User = { id: string; email: string; name: string | null; passwordHash: string };
const h = vi.hoisted(() => ({
  users: new Map<string, { id: string; email: string; name: string | null; passwordHash: string }>(),
  sessions: [] as string[],
  cookies: [] as string[],
  deletedSessionsFor: [] as string[],
  mails: [] as Array<{ to: string; subject: string; text: string; html: string }>,
  mailFails: false,
  rateOk: new Set<string>(),
  rateDenied: new Set<string>(),
  rateKeys: [] as string[],
  afterTasks: [] as Array<() => Promise<void> | void>,
  beforeTx: null as null | (() => void),
}));

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: (fn: () => Promise<void> | void) => void h.afterTasks.push(fn) }));
vi.mock("@/lib/ads/abuse", () => ({
  rateLimit: vi.fn(async (key: string) => {
    h.rateKeys.push(key);
    return ![...h.rateDenied].some((prefix) => key.startsWith(prefix));
  }),
}));
vi.mock("@/lib/ads/mailer", () => ({
  appBaseUrl: (origin: string) => origin,
  sendAdsMail: vi.fn(async (m: { to: string; subject: string; text: string; html: string }) => {
    if (h.mailFails) throw new Error("smtp down");
    h.mails.push(m);
    return "sent";
  }),
}));
vi.mock("@/lib/auth", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth")>()),
  getUserByEmail: vi.fn(async (email: string) => [...h.users.values()].find((u) => u.email === email.toLowerCase()) ?? null),
  createSession: vi.fn(async (userId: string) => { h.sessions.push(userId); return `session-${h.sessions.length}`; }),
  setSessionCookie: vi.fn(async (token: string) => { h.cookies.push(token); }),
}));
vi.mock("@/lib/prisma", () => {
  const prisma = {
    user: {
      // a snapshot, like a real read: later writes don't change what this request already loaded
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) => { const u = h.users.get(where.id); return u ? { ...u } : null; }),
      updateMany: vi.fn(async ({ where, data }: { where: { id: string; passwordHash: string }; data: { passwordHash: string } }) => {
        const u = h.users.get(where.id);
        if (!u || u.passwordHash !== where.passwordHash) return { count: 0 };
        u.passwordHash = data.passwordHash;
        return { count: 1 };
      }),
    },
    session: { deleteMany: vi.fn(async ({ where }: { where: { userId: string } }) => { h.deletedSessionsFor.push(where.userId); return { count: 2 }; }) },
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => { h.beforeTx?.(); return cb(prisma); }),
  };
  return { prisma };
});

import { POST as forgot } from "../forgot/route";
import { POST as reset } from "../reset/route";
import { GET as resetLink } from "../reset-link/route";
import { POST as signup } from "../signup/route";
import { checkResetToken, signResetToken } from "@/lib/ads/password-reset";
import { hashPassword, verifyPassword } from "@/lib/auth";

const SECRET = "route-test-secret-that-is-long-enough-123456";
const post = (path: string, body: unknown, headers: Record<string, string> = { "x-forwarded-for": "203.0.113.9" }) =>
  new NextRequest(`https://www.komendly.com${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const tokenFrom = (mail: { text: string }) => /token=([^\s&]+)/.exec(mail.text)?.[1] ?? "";
const flush = async () => { for (const t of h.afterTasks.splice(0)) await t(); };

let sam: User;
beforeEach(async () => {
  delete process.env.ADS_PASSWORD_RESET_SECRET;
  process.env.LIFECYCLE_EMAIL_SECRET = SECRET;
  h.users.clear(); h.sessions.length = 0; h.cookies.length = 0; h.deletedSessionsFor.length = 0; h.mails.length = 0;
  h.mailFails = false; h.rateDenied.clear(); h.rateKeys.length = 0; h.afterTasks.length = 0; h.beforeTx = null;
  sam = { id: "user_sam", email: "sam@shop.com", name: "Sam", passwordHash: await hashPassword("old password 1") };
  h.users.set(sam.id, sam);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("POST /api/ads/auth/forgot", () => {
  it("answers the same for an email with an account and one without (status, body)", async () => {
    const known = await forgot(post("/api/ads/auth/forgot", { email: "sam@shop.com" }));
    const unknown = await forgot(post("/api/ads/auth/forgot", { email: "nobody@nowhere.com" }));
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(await known.json()).toEqual(await unknown.json());
    expect([...known.headers.keys()].sort()).toEqual([...unknown.headers.keys()].sort());
  });
  it("emails a working link only to the real account, after the response; email case doesn't matter", async () => {
    await forgot(post("/api/ads/auth/forgot", { email: "nobody@nowhere.com" }));
    await forgot(post("/api/ads/auth/forgot", { email: "  SAM@Shop.com " }));
    expect(h.mails).toHaveLength(0); // nothing is sent before the response is out
    await flush();
    expect(h.mails).toHaveLength(1);
    const mail = h.mails[0]!;
    expect(mail.to).toBe("sam@shop.com");
    expect(mail.subject).toBe("Reset your Komendly password");
    expect(mail.text).toContain("https://www.komendly.com/api/ads/auth/reset-link?token=");
    expect(mail.text).not.toContain("/ads/reset-password?token="); // never a page address: analytics scripts would read it
    expect(mail.text).toContain("If you didn't ask for this, ignore this email.");
    expect(checkResetToken(tokenFrom(mail), sam)).toBe("ok");
  });
  it("a failing mail server changes nothing the caller sees", async () => {
    h.mailFails = true;
    const res = await forgot(post("/api/ads/auth/forgot", { email: "sam@shop.com" }));
    expect(res.status).toBe(200);
    await expect(flush()).resolves.toBeUndefined();
  });
  it("limits per IP and per email with a plain message, and sends nothing when limited", async () => {
    h.rateDenied.add("ads-forgot:sam@shop.com");
    const byEmail = await forgot(post("/api/ads/auth/forgot", { email: "sam@shop.com" }));
    expect(byEmail.status).toBe(429);
    expect((await byEmail.json()).error).toBe("Too many requests. Please wait a few minutes and try again.");
    // an unknown email is limited the same way (the limit says nothing about accounts)
    h.rateDenied.clear();
    h.rateDenied.add("ads-forgot-ip:203.0.113.9");
    const byIp = await forgot(post("/api/ads/auth/forgot", { email: "nobody@nowhere.com" }));
    expect(byIp.status).toBe(429);
    await flush();
    expect(h.mails).toHaveLength(0);
    expect(h.rateKeys).toEqual(expect.arrayContaining(["ads-forgot:sam@shop.com", "ads-forgot-ip:203.0.113.9"]));
  });
  it("refuses a malformed email in plain words", async () => {
    const res = await forgot(post("/api/ads/auth/forgot", { email: "not-an-email" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Enter a valid email address.");
    expect((await forgot(post("/api/ads/auth/forgot", "{bad json"))).status).toBe(400);
  });
  it("fails closed with a plain 503 when there is no signing secret (for any email)", async () => {
    delete process.env.LIFECYCLE_EMAIL_SECRET;
    for (const email of ["sam@shop.com", "nobody@nowhere.com"]) {
      const res = await forgot(post("/api/ads/auth/forgot", { email }));
      expect(res.status).toBe(503);
      expect((await res.json()).error).toBe("Password reset isn't available right now. Please try again later.");
    }
    await flush();
    expect(h.mails).toHaveLength(0);
  });
  it("never writes the token to the log", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    h.mailFails = true;
    await forgot(post("/api/ads/auth/forgot", { email: "sam@shop.com" }));
    await flush();
    const logged = JSON.stringify([...(console.error as unknown as { mock: { calls: unknown[] } }).mock.calls, ...info.mock.calls]);
    expect(logged).not.toMatch(/token=|\.[A-Za-z0-9_-]{40,}/);
  });
});

describe("POST /api/ads/auth/reset", () => {
  const linkFor = (user: User = sam, at = new Date()) => signResetToken(user, at, SECRET);

  it("sets the new password, signs the person in, and ends their other sessions", async () => {
    const oldHash = sam.passwordHash;
    const res = await reset(post("/api/ads/auth/reset", { token: linkFor(), password: "brand new pass" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(sam.passwordHash).not.toBe(oldHash);
    expect(await verifyPassword("brand new pass", sam.passwordHash)).toBe(true);
    expect(await verifyPassword("old password 1", sam.passwordHash)).toBe(false);
    expect(h.deletedSessionsFor).toEqual(["user_sam"]);
    expect(h.sessions).toEqual(["user_sam"]);
    expect(h.cookies).toEqual(["session-1"]);
  });
  it("works once: the same link after a successful reset is refused", async () => {
    const token = linkFor();
    expect((await reset(post("/api/ads/auth/reset", { token, password: "brand new pass" }))).status).toBe(200);
    const again = await reset(post("/api/ads/auth/reset", { token, password: "another new pass" }));
    expect(again.status).toBe(400);
    expect(await again.json()).toMatchObject({ code: "invalid_token", error: "This link has expired or was already used. Send a new link." });
    expect(h.sessions).toHaveLength(1);
    expect(await verifyPassword("brand new pass", sam.passwordHash)).toBe(true);
  });
  it("a request that loses the race for the same link gets nothing: no session, password untouched", async () => {
    const token = linkFor();
    h.beforeTx = () => { sam.passwordHash = "someone-else:changed0123456789"; };
    const res = await reset(post("/api/ads/auth/reset", { token, password: "brand new pass" }));
    expect(res.status).toBe(400);
    expect(sam.passwordHash).toBe("someone-else:changed0123456789");
    expect(h.sessions).toHaveLength(0);
    expect(h.deletedSessionsFor).toHaveLength(0);
  });
  it("refuses a link older than an hour with 410 and the same plain message", async () => {
    const res = await reset(post("/api/ads/auth/reset", { token: linkFor(sam, new Date(Date.now() - 61 * 60 * 1000)), password: "brand new pass" }));
    expect(res.status).toBe(410);
    expect(await res.json()).toMatchObject({ code: "expired_token", error: "This link has expired or was already used. Send a new link." });
    expect(h.sessions).toHaveLength(0);
  });
  it("refuses tampered, someone else's, unknown-user and junk tokens; no session, no password change", async () => {
    const oldHash = sam.passwordHash;
    const good = linkFor();
    const [body, sig] = good.split(".") as [string, string];
    const ghost = signResetToken({ id: "user_ghost", passwordHash: "x:yyyyyyyyyyyyyyyyyyyy" }, new Date(), SECRET);
    const other = { id: "user_other", email: "o@shop.com", name: null, passwordHash: await hashPassword("other pass 12") };
    h.users.set(other.id, other);
    const forged = `${Buffer.from(JSON.stringify({ uid: "user_other", exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url")}.${sig}`;
    for (const token of [`${body}.${sig.slice(0, -3)}AAA`, ghost, forged, "garbage", "a.b", ""]) {
      const res = await reset(post("/api/ads/auth/reset", { token, password: "brand new pass" }));
      expect(res.status, token).toBe(400);
      expect((await res.json()).error).toBe("This link has expired or was already used. Send a new link.");
    }
    expect((await reset(post("/api/ads/auth/reset", { password: "brand new pass" }))).status).toBe(400);
    expect(sam.passwordHash).toBe(oldHash);
    expect(h.sessions).toHaveLength(0);
    expect(h.cookies).toHaveLength(0);
  });
  it("enforces the sign-up password rule and keeps the link alive after a weak try", async () => {
    const token = linkFor();
    const weak = await reset(post("/api/ads/auth/reset", { token, password: "short" }));
    expect(weak.status).toBe(400);
    expect(await weak.json()).toMatchObject({ code: "weak_password", error: "Use at least 8 characters." });
    expect((await reset(post("/api/ads/auth/reset", { token, password: "x".repeat(201) }))).status).toBe(400);
    expect(h.sessions).toHaveLength(0);
    expect((await reset(post("/api/ads/auth/reset", { token, password: "exactly 8" }))).status).toBe(200);
  });
  it("limits attempts per IP", async () => {
    h.rateDenied.add("ads-reset-ip:");
    const res = await reset(post("/api/ads/auth/reset", { token: linkFor(), password: "brand new pass" }));
    expect(res.status).toBe(429);
    expect(h.sessions).toHaveLength(0);
  });
  it("fails closed with a 503 when there is no signing secret", async () => {
    const token = linkFor();
    delete process.env.LIFECYCLE_EMAIL_SECRET;
    const res = await reset(post("/api/ads/auth/reset", { token, password: "brand new pass" }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("Password reset isn't available right now. Please try again later.");
    expect(h.sessions).toHaveLength(0);
  });
});

describe("sign-up uses the same password rule", () => {
  it("answers 400 for a password under 8 characters before creating anything", async () => {
    const res = await signup(post("/api/ads/auth/signup", { email: "new@shop.com", password: "short" }));
    expect(res.status).toBe(400);
    expect(h.sessions).toHaveLength(0);
  });
  it("is wired to the shared schema, not its own copy", () => {
    const src = readFileSync(join(process.cwd(), "src/app/api/ads/auth/signup/route.ts"), "utf8");
    expect(src).toContain("password: passwordSchema");
    expect(src).not.toMatch(/password: z\.string\(\)\.min\(/);
  });
});

describe("GET /api/ads/auth/reset-link (the emailed link)", () => {
  const get = (token?: string) => resetLink(new NextRequest(`https://www.komendly.com/api/ads/auth/reset-link${token === undefined ? "" : `?token=${encodeURIComponent(token)}`}`));
  it("moves the token into a short-lived HttpOnly cookie and redirects to the clean page (no token in the address)", async () => {
    const token = signResetToken(sam, new Date(), SECRET);
    const res = await get(token);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://www.komendly.com/ads/reset-password");
    const cookie = res.cookies.get("kmd_pwreset");
    expect(cookie?.value).toBe(token);
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", maxAge: 3600 });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  });
  it("a missing or junk token still lands on the page (it shows the expired state) and sets no cookie", async () => {
    for (const t of [undefined, "", "garbage", "a.b"]) {
      const res = await get(t);
      expect(res.headers.get("location")).toBe("https://www.komendly.com/ads/reset-password");
      expect(res.cookies.get("kmd_pwreset")).toBeUndefined();
    }
  });
});

describe("POST /api/ads/auth/reset with the cookie", () => {
  const withCookie = (token: string, body: unknown) => {
    const req = post("/api/ads/auth/reset", body);
    req.cookies.set("kmd_pwreset", token);
    return req;
  };
  it("changes the password from the cookie token, signs in, and clears the cookie", async () => {
    const res = await reset(withCookie(signResetToken(sam, new Date(), SECRET), { password: "brand new pass" }));
    expect(res.status).toBe(200);
    expect(await verifyPassword("brand new pass", h.users.get(sam.id)!.passwordHash)).toBe(true);
    expect(h.cookies).toHaveLength(1);
    expect(res.cookies.get("kmd_pwreset")).toMatchObject({ value: "", maxAge: 0 });
  });
  it("with no token in the body and no cookie: the plain 'expired or already used' answer, nothing changes", async () => {
    const res = await reset(post("/api/ads/auth/reset", { password: "brand new pass" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "invalid_token" });
    expect(h.cookies).toHaveLength(0);
  });
  it("a tampered cookie token is refused", async () => {
    const good = signResetToken(sam, new Date(), SECRET);
    const res = await reset(withCookie(`${good.slice(0, -4)}AAAA`, { password: "brand new pass" }));
    expect(res.status).toBe(400);
    expect(h.cookies).toHaveLength(0);
  });
});
