// The "How did your ads do?" routes end to end, with a fake database: opening a link never records, a tap records once,
// the thank-you is paid once whatever they say, nothing goes live without a ticked consent, and a customer video needs the
// founder's tap. Real routes, real token code, real rules; mocked: database, credits, storage, AI gateway, rate limit.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  events: [] as Array<{ id: string; name: string; userId: string | null; workspaceId: string | null; props: Record<string, unknown>; createdAt: Date }>,
  seq: 0,
  clock: 0,
  credits: [] as Array<{ workspaceId: string; ref: string; delta: number; note: string | undefined }>,
  passes: [] as string[],
  after: [] as Array<() => Promise<void> | void>,
  gateway: { mode: "ok" as "ok" | "negative" | "promise" | "throw", calls: 0 },
  objects: new Map<string, number>(),
  rateOk: true,
}));

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: (fn: () => Promise<void> | void) => void h.after.push(fn) }));
vi.mock("@/lib/ads/abuse", () => ({ rateLimit: vi.fn(async () => h.rateOk) }));
vi.mock("@/lib/ads/storage", () => ({
  presignPut: vi.fn(async (key: string) => `https://storage.test/put/${key}`),
  presignGet: vi.fn(async (key: string) => `https://storage.test/get/${key}`),
  objectSize: vi.fn(async (key: string) => h.objects.get(key) ?? null),
}));
vi.mock("@/lib/ads/credits", () => ({
  applyCreditMutation: vi.fn(async (i: { workspaceId: string; stripeRef: string; delta: number; note?: string }) => {
    if (h.credits.some((c) => c.ref === i.stripeRef)) return { applied: false, delta: 0, balance: 0 };
    h.credits.push({ workspaceId: i.workspaceId, ref: i.stripeRef, delta: i.delta, note: i.note });
    return { applied: true, delta: i.delta, balance: i.delta };
  }),
  grantEditorPass: vi.fn(async (workspaceId: string, ref: string) => {
    if (h.passes.includes(ref)) return { applied: false, delta: 0, balance: 0 };
    h.passes.push(ref);
    return { applied: true, delta: 0, balance: 0 };
  }),
}));
vi.mock("@/lib/ai-gateway/client", () => ({
  gatewayText: vi.fn(async () => {
    h.gateway.calls++;
    if (h.gateway.mode === "throw") throw new Error("gateway down");
    const json = h.gateway.mode === "negative" ? { positive: false, firstPerson: true, promisesResults: false } : h.gateway.mode === "promise" ? { positive: true, firstPerson: true, promisesResults: true } : { positive: true, firstPerson: true, promisesResults: false };
    return { text: JSON.stringify(json), json };
  }),
}));
vi.mock("@/lib/prisma", () => {
  type W = Record<string, unknown>;
  const match = (e: { id: string; name: string; userId: string | null; workspaceId: string | null; createdAt: Date }, where: W): boolean => {
    for (const [k, v] of Object.entries(where)) {
      if (k === "props") continue;
      const val = (e as unknown as W)[k];
      if (k === "createdAt" && v && typeof v === "object") { if ((v as { gte?: Date }).gte && e.createdAt < (v as { gte: Date }).gte) return false; continue; }
      if (v && typeof v === "object" && "in" in (v as object)) { if (!((v as { in: unknown[] }).in).includes(val)) return false; continue; }
      if (val !== v) return false;
    }
    return true;
  };
  const adsEvent = {
    create: vi.fn(async ({ data }: { data: { name: string; userId?: string | null; workspaceId?: string | null; props: Record<string, unknown> } }) => {
      const row = { id: `ev${String(++h.seq).padStart(10, "0")}`, name: data.name, userId: data.userId ?? null, workspaceId: data.workspaceId ?? null, props: data.props, createdAt: new Date(1_800_000_000_000 + ++h.clock * 1000) };
      h.events.push(row);
      return { id: row.id };
    }),
    findFirst: vi.fn(async ({ where, orderBy }: { where: W; orderBy?: { createdAt: "asc" | "desc" } }) => {
      const rows = h.events.filter((e) => match(e, where)).sort((a, b) => (orderBy?.createdAt === "desc" ? b.createdAt.getTime() - a.createdAt.getTime() : a.createdAt.getTime() - b.createdAt.getTime()));
      return rows[0] ?? null;
    }),
    findMany: vi.fn(async ({ where, orderBy, take }: { where: W; orderBy?: { createdAt: "asc" | "desc" }; take?: number }) => {
      const rows = h.events.filter((e) => match(e, where)).sort((a, b) => (orderBy?.createdAt === "asc" ? a.createdAt.getTime() - b.createdAt.getTime() : b.createdAt.getTime() - a.createdAt.getTime()));
      return rows.slice(0, take ?? rows.length);
    }),
  };
  return {
    prisma: {
      adsEvent,
      user: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (where.id === "u1" ? { id: "u1", name: "Sam Smith" } : null)) },
      adsWorkspace: { findFirst: vi.fn(async ({ where }: { where: { ownerId?: string } }) => (where.ownerId === "u1" ? { id: "w1", name: "Sam's workspace" } : null)) },
      brandProfile: { findFirst: vi.fn(async () => ({ name: "Sam's Plumbing" })) },
    },
  };
});

import { signEmailToken } from "@/lib/ads/lifecycle/tokens";
import { PROOF_COOKIE } from "@/lib/ads/proof-loop";
import { loadPendingProof, loadPublishedProof } from "@/lib/ads/proof-loop-server";
import { GET as checkinGET, POST as checkinPOST } from "../proof-checkin/route";
import { POST as uploadPOST } from "../proof-upload/route";
import { POST as submitPOST } from "../proof-submit/route";
import { GET as decideGET, POST as decidePOST } from "../proof-decide/route";
import { GET as videoGET } from "../proof-video/[id]/route";

const SECRET = "test-secret";
const GOOD = "I posted the Facebook ads on Monday and two people called me by Wednesday. The words sounded just like me.";
const tokenFor = (u: string) => signEmailToken({ p: "proof", u }, SECRET);
const link = (path: string, t: string) => `https://www.komendly.com${path}?t=${encodeURIComponent(t)}`;
const form = (fields: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); return f; };
const cookieHeader = (u = "u1") => ({ cookie: `${PROOF_COOKIE}=${encodeURIComponent(tokenFor(u))}` });
const json = (path: string, body: unknown, headers: Record<string, string> = cookieHeader()) =>
  new NextRequest(`https://www.komendly.com${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const story = (over: Record<string, unknown> = {}) => ({ answer: "results", business: "Sam's Plumbing", made: "Facebook ads", happened: GOOD, displayName: "Sam", consent: true, videoKey: null, ...over });
const names = (n: string) => h.events.filter((e) => e.name === n);
async function settle() { for (const t of h.after.splice(0)) await t(); }

beforeEach(() => {
  process.env.LIFECYCLE_EMAIL_SECRET = SECRET;
  h.events.length = 0; h.seq = 0; h.clock = 0; h.credits.length = 0; h.passes.length = 0; h.after.length = 0;
  h.gateway.mode = "ok"; h.gateway.calls = 0; h.objects.clear(); h.rateOk = true;
});

describe("/api/ads/proof-checkin", () => {
  it("opening the link shows the four answers and records nothing (mail scanners open links)", async () => {
    const res = await checkinGET(new NextRequest(link("/api/ads/proof-checkin", tokenFor("u1"))));
    const html = await res.text();
    expect(res.status).toBe(200);
    for (const label of ["Yes, I&#39;ve had calls or leads", "It&#39;s too early to tell", "I haven&#39;t posted them yet", "They weren&#39;t right for my business"]) expect(html).toContain(label);
    expect(h.events).toHaveLength(0);
  });
  it("a bad or someone-else's-kind link is refused", async () => {
    expect((await checkinGET(new NextRequest(link("/api/ads/proof-checkin", "nope")))).status).toBe(400);
    expect((await checkinGET(new NextRequest(link("/api/ads/proof-checkin", signEmailToken({ p: "unsub", u: "u1" }, SECRET))))).status).toBe(400);
  });
  it("a tap records the answer, keeps the token in an HttpOnly cookie and goes to the page without it in the address", async () => {
    const t = tokenFor("u1");
    const res = await checkinPOST(new NextRequest(link("/api/ads/proof-checkin", t), { method: "POST", body: form({ answer: "results" }) }));
    expect(res.status).toBe(303);
    const to = new URL(res.headers.get("location") ?? "");
    expect(to.pathname + to.search).toBe("/ads/share?a=results");
    expect(res.headers.get("location")).not.toContain(t);
    const set = res.headers.get("set-cookie") ?? "";
    expect(set).toContain(`${PROOF_COOKIE}=`);
    expect(set.toLowerCase()).toContain("httponly");
    expect(names("proof_checkin_answer")).toHaveLength(1);
    expect(names("proof_checkin_answer")[0]).toMatchObject({ userId: "u1", workspaceId: "w1", props: { answer: "results" } });
  });
  it("an unknown answer records nothing", async () => {
    const res = await checkinPOST(new NextRequest(link("/api/ads/proof-checkin", tokenFor("u1")), { method: "POST", body: form({ answer: "great" }) }));
    expect(res.status).toBe(400);
    expect(h.events).toHaveLength(0);
  });
});

describe("/api/ads/proof-submit", () => {
  it("needs the cookie from the tap", async () => {
    expect((await submitPOST(json("/api/ads/proof-submit", story(), {}))).status).toBe(401);
    expect(h.credits).toHaveLength(0);
  });
  it("a happy written story with consent: saved, thanked once, screened after the response, then live word for word", async () => {
    const res = await submitPOST(json("/api/ads/proof-submit", story()));
    expect(await res.json()).toMatchObject({ ok: true, credits: 20, editorPass: false });
    expect(h.credits).toEqual([{ workspaceId: "w1", ref: "proof_reward:w1", delta: 20, note: "Thank-you for your feedback" }]);
    expect(await loadPublishedProof()).toEqual([]); // not live until the check has run
    await settle();
    const live = await loadPublishedProof();
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ displayName: "Sam", business: "Sam's Plumbing", quote: GOOD, hasVideo: false });
    expect(h.gateway.calls).toBe(1);
  });
  it("the AI check not sure (unhappy, promises, or the gateway is down): it waits for the founder and is not live", async () => {
    for (const mode of ["negative", "promise", "throw"] as const) {
      h.events.length = 0; h.credits.length = 0; h.gateway.mode = mode;
      await submitPOST(json("/api/ads/proof-submit", story()));
      await settle();
      expect(await loadPublishedProof()).toEqual([]);
      expect(await loadPendingProof(new Date(1_800_000_100_000))).toHaveLength(1);
    }
  });
  it("text that needs a person never even reaches the AI", async () => {
    await submitPOST(json("/api/ads/proof-submit", story({ happened: `${GOOD} Call me on 555 123 4567.` })));
    await settle();
    expect(h.gateway.calls).toBe(0);
    expect(await loadPublishedProof()).toEqual([]);
    expect(await loadPendingProof(new Date(1_800_000_100_000))).toHaveLength(1);
  });
  it("no consent: thanked all the same, never shown, never even waiting for approval", async () => {
    const res = await submitPOST(json("/api/ads/proof-submit", story({ consent: false })));
    expect(await res.json()).toMatchObject({ ok: true, credits: 20 });
    await settle();
    expect(h.gateway.calls).toBe(0);
    expect(await loadPublishedProof()).toEqual([]);
    expect(await loadPendingProof(new Date(1_800_000_100_000))).toEqual([]);
  });
  it("private feedback ('not right'): the same thank-you, never shown anywhere, even if a consent box is sent", async () => {
    const res = await submitPOST(json("/api/ads/proof-submit", story({ answer: "not_right", happened: "The pictures did not match my work at all.", consent: true })));
    expect(await res.json()).toMatchObject({ ok: true, credits: 20 });
    await settle();
    expect(h.credits).toHaveLength(1);
    expect(await loadPublishedProof()).toEqual([]);
    expect(await loadPendingProof(new Date(1_800_000_100_000))).toEqual([]);
    expect(names("proof_submitted")[0]!.props.consent).toBe(false);
  });
  it("a second send pays nothing more and adds nothing", async () => {
    await submitPOST(json("/api/ads/proof-submit", story()));
    const again = await submitPOST(json("/api/ads/proof-submit", story({ happened: `${GOOD} Again.` })));
    expect(await again.json()).toMatchObject({ ok: true, already: true, credits: 0 });
    expect(h.credits).toHaveLength(1);
    expect(names("proof_submitted")).toHaveLength(1);
  });
  it("a story that is too short is refused with a plain message and pays nothing", async () => {
    const res = await submitPOST(json("/api/ads/proof-submit", story({ happened: "Good." })));
    expect(res.status).toBe(400);
    expect((await res.json()).message).toMatch(/a bit more/);
    expect(h.credits).toHaveLength(0);
  });
  it("a video: must be this customer's own finished upload; it earns the editor pass and always waits for the founder", async () => {
    expect((await submitPOST(json("/api/ads/proof-submit", story({ videoKey: "proof/other/abc.mp4" })))).status).toBe(400);
    expect((await submitPOST(json("/api/ads/proof-submit", story({ videoKey: "proof/w1/missing.mp4" })))).status).toBe(400);
    h.objects.set("proof/w1/ok.mp4", 8_000_000);
    const res = await submitPOST(json("/api/ads/proof-submit", story({ videoKey: "proof/w1/ok.mp4" })));
    expect(await res.json()).toMatchObject({ ok: true, credits: 20, editorPass: true });
    expect(h.passes).toEqual(["proof_pass:w1"]);
    await settle();
    expect(h.gateway.calls).toBe(0);
    expect(await loadPublishedProof()).toEqual([]);
    const waiting = await loadPendingProof(new Date(1_800_000_100_000));
    expect(waiting).toHaveLength(1);
    expect(waiting[0]!.hasVideo).toBe(true);
  });
});

describe("/api/ads/proof-upload", () => {
  const up = (body: unknown, headers?: Record<string, string>) => uploadPOST(json("/api/ads/proof-upload", body, headers));
  it("needs the cookie, a phone-video type and a sane size", async () => {
    expect((await up({ bytes: 5_000_000, type: "video/mp4" }, {})).status).toBe(401);
    expect((await up({ bytes: 5_000_000, type: "application/pdf" })).status).toBe(400);
    expect((await up({ bytes: 200 * 1024 * 1024, type: "video/mp4" })).status).toBe(400);
    h.rateOk = false;
    expect((await up({ bytes: 5_000_000, type: "video/mp4" })).status).toBe(429);
  });
  it("hands back a one-time address under this workspace's folder", async () => {
    const res = await up({ bytes: 12_000_000, type: "video/quicktime" });
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.key).toMatch(/^proof\/w1\/[0-9a-f]{24}\.mov$/);
    expect(body.url).toContain(body.key);
  });
});

describe("the founder's approve / don't-publish page", () => {
  async function pendingStory(over: Record<string, unknown> = {}) {
    await submitPOST(json("/api/ads/proof-submit", story({ happened: `${GOOD} Call 555 123 4567.`, ...over })));
    await settle();
    return names("proof_submitted")[0]!.id;
  }
  const okLink = (id: string) => link("/api/ads/proof-decide", signEmailToken({ p: "proofok", s: id }, SECRET));
  it("opening it shows the story and records nothing", async () => {
    const id = await pendingStory();
    const before = h.events.length;
    const res = await decideGET(new NextRequest(okLink(id)));
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("two people called me");
    expect(html).toContain("Publish it");
    expect(h.events).toHaveLength(before);
  });
  it("a bad link or a person's check-in link does not work", async () => {
    expect((await decideGET(new NextRequest(link("/api/ads/proof-decide", "nope")))).status).toBe(400);
    expect((await decideGET(new NextRequest(link("/api/ads/proof-decide", tokenFor("u1"))))).status).toBe(400);
  });
  it("publish puts it live; don't publish keeps it off", async () => {
    const id = await pendingStory();
    expect((await decidePOST(new NextRequest(okLink(id), { method: "POST", body: form({ decision: "approved" }) }))).status).toBe(200);
    expect((await loadPublishedProof()).map((x) => x.id)).toEqual([id]);
    await decidePOST(new NextRequest(okLink(id), { method: "POST", body: form({ decision: "rejected" }) }));
    expect(await loadPublishedProof()).toEqual([]);
  });
  it("can never publish something the customer did not agree to show", async () => {
    await submitPOST(json("/api/ads/proof-submit", story({ consent: false })));
    const id = names("proof_submitted")[0]!.id;
    const res = await decidePOST(new NextRequest(okLink(id), { method: "POST", body: form({ decision: "approved" }) }));
    expect(res.status).toBe(400);
    expect(await loadPublishedProof()).toEqual([]);
    const html = await (await decideGET(new NextRequest(okLink(id)))).text();
    expect(html).toContain("NO consent");
    expect(html).toMatch(/disabled/);
  });
});

describe("/api/ads/proof-video/[id]", () => {
  const get = (id: string) => videoGET(new Request(`https://www.komendly.com/api/ads/proof-video/${id}`), { params: Promise.resolve({ id }) });
  it("answers only for a live, consented story with a video", async () => {
    h.objects.set("proof/w1/ok.mp4", 8_000_000);
    await submitPOST(json("/api/ads/proof-submit", story({ videoKey: "proof/w1/ok.mp4" })));
    await settle();
    const id = names("proof_submitted")[0]!.id;
    expect((await get(id)).status).toBe(404); // waiting for the founder: not public
    await decidePOST(new NextRequest(link("/api/ads/proof-decide", signEmailToken({ p: "proofok", s: id }, SECRET)), { method: "POST", body: form({ decision: "approved" }) }));
    const res = await get(id);
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://storage.test/get/proof/w1/ok.mp4");
    expect((await get("not-a-real-id!")).status).toBe(404);
  });
});

