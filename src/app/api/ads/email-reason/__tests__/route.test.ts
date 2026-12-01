import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const created: unknown[] = [];
vi.mock("@/lib/prisma", () => ({
  prisma: {
    adsWorkspace: { findFirst: vi.fn(async () => ({ id: "w1" })) },
    adsEvent: { create: vi.fn(async (a: unknown) => { created.push(a); return {}; }) },
  },
}));

import { GET, POST } from "../route";
import { signEmailToken } from "@/lib/ads/lifecycle/tokens";

const SECRET = "test-secret";
const url = (t: string) => `https://www.komendly.com/api/ads/email-reason?t=${encodeURIComponent(t)}`;
const post = (t: string, body: Record<string, string>) => new NextRequest(url(t), { method: "POST", body: new URLSearchParams(body), headers: { "content-type": "application/x-www-form-urlencoded" } });

describe("/api/ads/email-reason", () => {
  beforeEach(() => { created.length = 0; process.env.LIFECYCLE_EMAIL_SECRET = SECRET; });

  it("GET shows the answers and records nothing (mail scanners open links)", async () => {
    const res = await GET(new NextRequest(url(signEmailToken({ p: "reason", u: "u1" }, SECRET))));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("I don&#39;t have time to post ads");
    expect(created).toHaveLength(0);
  });

  it("POST records one winback_reason for the signed user", async () => {
    const res = await POST(post(signEmailToken({ p: "reason", u: "u1" }, SECRET), { reason: "too_expensive" }));
    expect(res.status).toBe(200);
    expect(created).toEqual([{ data: { name: "winback_reason", userId: "u1", workspaceId: "w1", props: { reason: "too_expensive", via: "email", kind: "fresh_m1" } } }]);
  });

  it("rejects a bad token, an unsubscribe token, and an unknown answer", async () => {
    expect((await POST(post("junk", { reason: "no_time" }))).status).toBe(400);
    expect((await POST(post(signEmailToken({ p: "unsub", u: "u1" }, SECRET), { reason: "no_time" }))).status).toBe(400);
    expect((await POST(post(signEmailToken({ p: "reason", u: "u1" }, SECRET), { reason: "<b>x</b>" }))).status).toBe(400);
    expect((await GET(new NextRequest(url("junk")))).status).toBe(400);
    expect(created).toHaveLength(0);
  });
});
