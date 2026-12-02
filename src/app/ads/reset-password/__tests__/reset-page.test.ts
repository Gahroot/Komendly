// The reset page decides what to show from the token, on the server, before anyone types a new password.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ users: new Map<string, { id: string; email: string; name: string | null; passwordHash: string }>(), cookie: undefined as string | undefined }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => (name === "kmd_pwreset" && h.cookie !== undefined ? { name, value: h.cookie } : undefined) }) }));
vi.mock("@/lib/prisma", () => ({ prisma: { user: { findUnique: async ({ where }: { where: { id: string } }) => { const u = h.users.get(where.id); return u ? { ...u } : null; } } } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }) }));

import ResetPage from "../page";
import { signResetToken } from "@/lib/ads/password-reset";

const SECRET = "page-test-secret-that-is-long-enough-12345";
const sam = { id: "user_sam", email: "sam@shop.com", name: "Sam", passwordHash: `${"a".repeat(32)}:${"b".repeat(100)}0123456789abcdef` };
// The token arrives in the HttpOnly cookie set by /api/ads/auth/reset-link, never in the page address.
const render = async (token?: string) => { h.cookie = token; return renderToStaticMarkup(await ResetPage()); };
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

beforeEach(() => {
  delete process.env.ADS_PASSWORD_RESET_SECRET;
  process.env.LIFECYCLE_EMAIL_SECRET = SECRET;
  h.users.clear();
  h.users.set(sam.id, { ...sam });
});

describe("/ads/reset-password", () => {
  it("live link: shows the form", async () => {
    const out = await render(signResetToken(sam, new Date(), SECRET));
    expect(text(out)).toContain("Choose a new password");
    expect(out).toContain('autoComplete="new-password"');
  });
  it("expired link: shows the 'expired or already used' state, no form", async () => {
    const out = await render(signResetToken(sam, new Date(Date.now() - 2 * 3600 * 1000), SECRET));
    expect(text(out)).toContain("This link has expired or was already used. Send a new link.");
    expect(out).not.toContain('type="password"');
  });
  it("used link (the password changed since): same dead state", async () => {
    const token = signResetToken(sam, new Date(), SECRET);
    h.users.set(sam.id, { ...sam, passwordHash: `${"c".repeat(32)}:${"d".repeat(100)}ffffffffffffffff` });
    expect(text(await render(token))).toContain("This link has expired or was already used.");
  });
  it("missing or junk token: dead state", async () => {
    expect(text(await render())).toContain("This link has expired or was already used.");
    expect(text(await render("junk"))).toContain("This link has expired or was already used.");
  });
  it("no signing secret: says reset isn't available, no form", async () => {
    delete process.env.LIFECYCLE_EMAIL_SECRET;
    const out = await render("anything");
    expect(text(out)).toContain("Password reset isn't available right now.");
    expect(out).not.toContain('type="password"');
  });
});
