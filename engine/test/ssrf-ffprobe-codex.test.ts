import { describe, expect, it, vi } from "vitest";
import { isBlockedIp, assertPublicUrl } from "../src/net/ssrf";
import { CodexAuth, type CodexCreds } from "../src/providers/codex-auth";
import { createSmtpSender } from "../src/lifecycle/mail";

describe("ssrf IPv6-mapped IPv4 hardening", () => {
  it("blocks hex IPv4-mapped IPv6, deprecated IPv4-compatible, NAT64, 6to4, and Teredo private addresses", () => {
    for (const ip of [
      "::ffff:7f00:1",
      "::ffff:a9fe:a9fe",
      "::ffff:a00:1",
      "::ffff:127.0.0.1",
      "0:0:0:0:0:ffff:7f00:1",
      "::127.0.0.1",
      "::7f00:1",
      "64:ff9b::127.0.0.1",
      "64:ff9b:1::1",
      "2002:7f00:0001::",
      "2001::1",
    ]) {
      expect(isBlockedIp(ip), `expected ${ip} to be blocked`).toBe(true);
    }
    expect(isBlockedIp("::ffff:5db8:d822")).toBe(false); // 93.184.216.34
    expect(isBlockedIp("2606:2800:220:1:248:1893:25c8:1946")).toBe(false);
  });

  it("blocks URLs normalized by WHATWG URL parser to hex ::ffff: form", async () => {
    await expect(assertPublicUrl("http://[::ffff:127.0.0.1]/")).rejects.toThrow();
    await expect(assertPublicUrl("http://[::ffff:169.254.169.254]/")).rejects.toThrow();
  });
});

describe("CodexAuth health recovery", () => {
  it("recovers from transient refresh failure via cooldown retry and shared store adoption", async () => {
    let now = 1_000_000;
    let calls = 0;
    const remoteCreds: CodexCreds = { accessToken: "a", refreshToken: "r1", expiresAt: now + 1000, accountId: "acc1" };
    const fetchImpl = vi.fn(async () => {
      calls++;
      if (calls === 1) return new Response("boom", { status: 503 });
      return new Response(JSON.stringify({ access_token: "a2", refresh_token: "r2", expires_in: 3600 }), { status: 200 });
    });
    let stored: CodexCreds = remoteCreds;
    const auth = new CodexAuth({
      authJson: JSON.stringify(remoteCreds),
      now: () => now,
      fetchImpl: fetchImpl as typeof fetch,
      store: {
        read: async () => stored,
        seed: async (c) => { stored = c; },
        locked: async (fn) => {
          const res = await fn(stored);
          if (res.write) stored = res.creds;
          return res.creds;
        },
      },
    });
    // First refresh fails transiently.
    expect(await auth.health()).toEqual({ ok: false, message: "Codex token refresh failed (503); log in again" });
    // Within 60s cooldown it returns the cached error without hammering OAuth.
    now += 10_000;
    expect((await auth.health()).ok).toBe(false);
    expect(calls).toBe(1);
    // After 60s cooldown it retries and recovers cleanly.
    now += 60_000;
    expect(await auth.health()).toEqual({ ok: true });
    expect(calls).toBe(2);
  });
});

describe("lifecycle mail transport cache", () => {
  it("returns callable senders without throwing on repeated creation", () => {
    const env = { SMTP_HOST: "127.0.0.1", SMTP_PORT: "587", SMTP_USER: "u", SMTP_PASS: "p" } as NodeJS.ProcessEnv;
    expect(typeof createSmtpSender(env)).toBe("function");
    expect(typeof createSmtpSender(env)).toBe("function");
  });
});
