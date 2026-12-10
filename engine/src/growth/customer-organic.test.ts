// Customer organic publisher with fakes only: an in-memory db, a fake Graph fetch and a fake storage. Never touches a real account.
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { encryptToken, tokenKey } from "../../../src/lib/ads/meta/core/crypto";
import { organicInsightsTick, organicPlanTick, organicPublishTick, type OrganicDeps } from "./customer-organic";
import type { Db } from "../db";

const KEY = randomBytes(32).toString("base64");
const NOW = new Date("2026-12-09T15:00:00Z");
const SCOPES = ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "instagram_basic", "instagram_content_publish", "read_insights", "instagram_manage_insights"];

type Row = Record<string, any>;
function match(r: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => {
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("in" in v) return v.in.includes(r[k]);
      if ("lte" in v || "gte" in v) return (v.lte === undefined || r[k] <= v.lte) && (v.gte === undefined || r[k] >= v.gte);
      if ("not" in v) return r[k] !== v.not;
      if ("isEmpty" in v) return (r[k]?.length === 0) === v.isEmpty;
      return true;
    }
    if (v instanceof Date) return r[k]?.getTime?.() === v.getTime();
    return r[k] === v;
  });
}
let seq = 0;
function table(rows: Row[], uniq: string[][] = []) {
  return {
    rows,
    async findMany(a: { where?: Row; take?: number } = {}) { return rows.filter((r) => match(r, a.where)).slice(0, a.take ?? 1e6).map((r) => ({ ...r })); },
    async findUnique(a: { where: Row }) {
      const w = Object.values(a.where).some((v) => v && typeof v === "object" && !(v instanceof Date)) ? Object.assign({}, ...Object.values(a.where)) : a.where;
      const r = rows.find((x) => match(x, w)); return r ? { ...r } : null;
    },
    async findFirst(a: { where?: Row } = {}) { const r = rows.find((x) => match(x, a.where)); return r ? { ...r } : null; },
    async create(a: { data: Row }) {
      for (const u of uniq) if (rows.some((r) => u.every((k) => r[k] === a.data[k]))) throw Object.assign(new Error("unique"), { code: "P2002" });
      const r = { id: `id${++seq}`, createdAt: new Date(NOW), updatedAt: new Date(NOW), attempts: 1, status: "posting", ...a.data }; rows.push(r); return { ...r };
    },
    async update(a: { where: Row; data: Row }) { const r = rows.find((x) => match(x, a.where))!; Object.assign(r, bump(a.data), { updatedAt: new Date((r.updatedAt?.getTime?.() ?? NOW.getTime()) + 1) }); return { ...r }; },
    async updateMany(a: { where: Row; data: Row }) { const hit = rows.filter((x) => match(x, a.where)); for (const r of hit) Object.assign(r, bump(a.data, r), { updatedAt: new Date((r.updatedAt?.getTime?.() ?? NOW.getTime()) + 1) }); return { count: hit.length }; },
    async upsert(a: { where: Row; create: Row; update: Row }) { const r = await this.findUnique({ where: a.where }); return r ? this.update({ where: { id: r.id }, data: a.update }) : this.create({ data: a.create }); },
  };
}
const bump = (d: Row, r?: Row) => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v && typeof v === "object" && "increment" in v ? (r?.[k] ?? 0) + v.increment : v]));

function world(over: { policy?: Row; conn?: Row; item?: Row; flag?: boolean } = {}) {
  const t = {
    adsFeatureFlag: table(over.flag === false ? [] : [{ key: "sys_customer_organic", enabled: true }]),
    organicPolicy: table([{ id: "p1", workspaceId: "w1", postsPerWeek: 2, channels: ["facebook", "instagram"], prohibitedTopics: [], brandRules: [], review: "approve_each", autoAgreedAt: null, paused: false, timezone: "America/New_York", postHour: 10, ...over.policy }]),
    organicConnection: table([{ id: "c1", workspaceId: "w1", pageId: "PAGE1", pageName: "Joe", igUserId: "IG1", pageTokenEnc: encryptToken("PAGE_TOKEN", tokenKey(KEY)), grantedScopes: SCOPES, status: "connected", reconnectNoticeAt: null, ...over.conn }]),
    growthService: table([{ id: "g1", workspaceId: "w1", status: "active", notifyEmail: "owner@example.com", briefConfirmedAt: NOW, brief: { businessName: "Joe's Roofing", services: ["roof repair"], facts: ["We repair roofs in Austin"], bookingUrl: "https://joes.example/book" } }]),
    brandProfile: table([{ id: "b1", workspaceId: "w1", name: "Joe's", facts: [], updatedAt: NOW }]),
    adsWorkspace: table([{ id: "w1", name: "Joe", ownerId: "u1" }]),
    user: table([{ id: "u1", email: "owner@example.com" }]),
    contentItem: table([{ id: "i1", workspaceId: "w1", planId: null, channels: ["facebook", "instagram"], format: "image", captions: { facebook: "We repair roofs in Austin.\n\nhttps://joes.example/book?utm_source=facebook", instagram: "We repair roofs in Austin." }, assetRefs: { adId: "a1", storageKey: "ads/a1.png", mime: "image/png", ratio: "1:1", headline: "Headline a1", body: null, cta: null }, scheduledFor: new Date(NOW.getTime() - 60_000), status: "scheduled", ideaKey: "fact:x", ideaKind: "fact", idempotencyKey: "k1", results: {}, createdAt: NOW, updatedAt: NOW, ...over.item }], [["idempotencyKey"]]),
    contentPost: table([], [["itemId", "channel"]]),
    contentInsight: table([], [["itemId", "channel"]]),
    contentPlan: table([]),
    adsEvent: table([]),
    ad: table([]), adPerformanceDay: table([]), marketingMandate: table([]),
  };
  // include: { posts } and { item } emulation
  const items = t.contentItem;
  const findMany = items.findMany.bind(items);
  items.findMany = (async (a: any) => (await findMany(a)).map((r: Row) => ({ ...r, posts: t.contentPost.rows.filter((p) => p.itemId === r.id).map((p) => ({ ...p })) }))) as any;
  const posts = t.contentPost;
  const pfind = posts.findMany.bind(posts);
  posts.findMany = (async (a: any) => (await pfind(a)).map((r: Row) => ({ ...r, item: { format: t.contentItem.rows.find((i) => i.id === r.itemId)?.format } }))) as any;
  return t;
}

const stor = () => {
  const puts: string[] = [];
  return { puts, async put(k: string) { puts.push(k); }, async get() { return Buffer.from(await (await import("sharp")).default({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).png().toBuffer()); }, async presignGet(k: string) { return `https://s3.test/${k}?sig=1`; }, async deleteRunObjects() { return 0; }, async ping() {} };
};
type Call = { url: string; body: string };
function graph(fail: Partial<Record<"photos" | "media" | "media_publish", string>> = {}) {
  const calls: Call[] = [];
  const fetch = async (u: string | URL, init?: RequestInit) => {
    const url = String(u); calls.push({ url, body: String(init?.body ?? "") });
    const bad = (m: string) => new Response(JSON.stringify({ error: { message: m, code: 1 } }), { status: 400 });
    if (url.includes("/photos")) return fail.photos ? bad(fail.photos) : new Response(JSON.stringify({ post_id: "FBPOST1" }));
    if (url.endsWith("/media")) return fail.media ? bad(fail.media) : new Response(JSON.stringify({ id: "CONT1" }));
    if (url.includes("CONT1")) return new Response(JSON.stringify({ status_code: "FINISHED" }));
    if (url.includes("/media_publish")) return fail.media_publish ? bad(fail.media_publish) : new Response(JSON.stringify({ id: "IGPOST1" }));
    if (url.includes("/insights")) return new Response(JSON.stringify({ data: [{ values: [{ value: 42 }] }] }));
    return new Response("{}", { status: 404 });
  };
  return { calls, fetch: fetch as unknown as OrganicDeps["fetch"] };
}
const mk = (w: ReturnType<typeof world>, g = graph(), over: Partial<OrganicDeps> = {}) => {
  const sent: Array<{ to: string; subject: string; text: string }> = [];
  const d: OrganicDeps = { db: w as unknown as Db, storage: stor() as never, provider: null, notify: async (m) => { sent.push(m); }, env: { ADS_TOKEN_KEY: KEY }, now: NOW, fetch: g.fetch, sleep: async () => {}, ...over };
  return { d, sent, g, w };
};
const posts = (w: ReturnType<typeof world>) => w.contentPost.rows.map((p) => `${p.channel}:${p.status}`).sort();

describe("organic publish tick", () => {
  it("DRY RUN by default: flag off or ORGANIC_DRY_RUN=1 -> counts, never calls Meta, writes nothing", async () => {
    for (const [flag, env] of [[false, {}], [true, { ORGANIC_DRY_RUN: "1" }]] as const) {
      const w = world({ flag }); const { d, g } = mk(w, graph(), { env: { ADS_TOKEN_KEY: KEY, ...env } });
      const r = await organicPublishTick(d);
      expect(r).toMatchObject({ dry: true, due: 1, wouldPublish: 1, posted: 0 });
      expect(g.calls).toHaveLength(0);
      expect(w.contentPost.rows).toHaveLength(0);
    }
  });
  it("publishes both channels once, claim-before-send, status published; a second tick does nothing", async () => {
    const w = world(); const { d, g } = mk(w);
    const r = await organicPublishTick(d);
    expect(r).toMatchObject({ dry: false, posted: 2, failed: 0 });
    expect(posts(w)).toEqual(["facebook:posted", "instagram:posted"]);
    expect(w.contentItem.rows[0]).toMatchObject({ status: "published", providerPostId: "FBPOST1" });
    const photo = g.calls.find((c) => c.url.includes("/photos"))!;
    expect(photo.body).toContain("access_token=PAGE_TOKEN");
    expect(photo.body).toContain("sig%3D1"); // presigned url from storage
    expect((d.storage as unknown as { puts: string[] }).puts).toEqual(["organic/i1/instagram.jpg"]); // PNG -> JPEG for Instagram
    const n = g.calls.length;
    await organicPublishTick({ ...d, now: new Date(NOW.getTime() + 600_000) });
    expect(g.calls.length).toBe(n); // no duplicate
  });
  it("two overlapping runs cannot double-post: the unique claim wins", async () => {
    const w = world(); const { d, g } = mk(w);
    await Promise.all([organicPublishTick(d), organicPublishTick(d)]);
    expect(g.calls.filter((c) => c.url.includes("/photos"))).toHaveLength(1);
    expect(g.calls.filter((c) => c.url.includes("/media_publish"))).toHaveLength(1);
  });
  it("partial success: Facebook ok, Instagram fails -> partial; retry sends only Instagram after the backoff", async () => {
    const w = world(); const { d, g } = mk(w, graph({ media: "Media upload failed (code 2)" }));
    await organicPublishTick(d);
    expect(posts(w)).toEqual(["facebook:posted", "instagram:failed"]);
    expect(w.contentItem.rows[0]!.status).toBe("partial");
    const photos = g.calls.filter((c) => c.url.includes("/photos")).length;
    await organicPublishTick({ ...d, now: new Date(NOW.getTime() + 60_000) }); // too soon
    expect(w.contentPost.rows.find((p) => p.channel === "instagram")!.attempts).toBe(1);
    const ok = graph();
    await organicPublishTick({ ...d, fetch: ok.fetch, now: new Date(NOW.getTime() + 20 * 60_000) });
    expect(posts(w)).toEqual(["facebook:posted", "instagram:posted"]);
    expect(w.contentItem.rows[0]!.status).toBe("published");
    expect(ok.calls.some((c) => c.url.includes("/photos"))).toBe(false); // Facebook not re-posted
    expect(g.calls.filter((c) => c.url.includes("/photos")).length).toBe(photos);
  });
  it("token expiry: needs_reconnect, owner emailed once, nothing lost; posts after reconnect", async () => {
    const w = world(); const { d, sent } = mk(w, graph({ photos: "Error validating access token: Session has expired (code 190)" }));
    await organicPublishTick(d);
    expect(w.organicConnection.rows[0]).toMatchObject({ status: "needs_reconnect" });
    expect(w.contentItem.rows[0]!.status).toBe("scheduled");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("owner@example.com");
    expect(sent[0]!.subject).toMatch(/Reconnect/);
    await organicPublishTick({ ...d, now: new Date(NOW.getTime() + 3_600_000) });
    expect(sent).toHaveLength(1); // blocked while needs_reconnect, no second email, no Graph call
    Object.assign(w.organicConnection.rows[0]!, { status: "connected", reconnectNoticeAt: null });
    const ok = graph();
    await organicPublishTick({ ...d, fetch: ok.fetch, now: new Date(NOW.getTime() + 7_200_000) });
    expect(posts(w)).toEqual(["facebook:posted", "instagram:posted"]);
  });
  it("ambiguous failure (network drop) is unconfirmed: never auto-retried, owner told to check", async () => {
    const w = world({ policy: { channels: ["facebook"] }, item: { channels: ["facebook"] } });
    const failing = { calls: [] as Call[], fetch: (async () => { throw new TypeError("fetch failed"); }) as unknown as OrganicDeps["fetch"] };
    const { d, sent } = mk(w, failing as never);
    await organicPublishTick(d);
    expect(posts(w)).toEqual(["facebook:unconfirmed"]);
    expect(w.contentItem.rows[0]!.status).toBe("failed");
    expect(sent[0]!.subject).toMatch(/Check your page/);
    const ok = graph();
    await organicPublishTick({ ...d, fetch: ok.fetch, now: new Date(NOW.getTime() + 7_200_000) });
    expect(ok.calls).toHaveLength(0);
  });
  it("a policy refusal is terminal", async () => {
    const w = world({ policy: { channels: ["facebook"] }, item: { channels: ["facebook"] } });
    const { d } = mk(w, graph({ photos: "Your post violates our community standards (code 368)" }));
    await organicPublishTick(d);
    const ok = graph();
    await organicPublishTick({ ...d, fetch: ok.fetch, now: new Date(NOW.getTime() + 7_200_000) });
    expect(ok.calls).toHaveLength(0);
    expect(w.contentItem.rows[0]!.status).toBe("failed");
  });
  it("respects pause, approval state, missing scopes, unopted channels and owner pause; never posts unapproved", async () => {
    for (const over of [
      { policy: { paused: true } }, { item: { status: "approval_pending" } }, { item: { status: "skipped" } }, { conn: { status: "needs_reconnect" } },
      { conn: { grantedScopes: ["pages_show_list"] } }, { policy: { channels: [] } },
    ]) {
      const w = world(over); const { d, g } = mk(w);
      const r = await organicPublishTick(d);
      expect(r.posted, JSON.stringify(over)).toBe(0);
      expect(g.calls).toHaveLength(0);
    }
    const w = world(); w.growthService.rows[0]!.status = "paused"; const { d, g } = mk(w);
    await organicPublishTick(d); expect(g.calls).toHaveLength(0);
  });
  it("Instagram is not attempted without a linked account; Facebook still posts", async () => {
    const w = world({ conn: { igUserId: null } }); const { d } = mk(w);
    await organicPublishTick(d);
    expect(posts(w)).toEqual(["facebook:posted"]);
    expect(w.contentItem.rows[0]!.status).toBe("partial"); // instagram still owed: never reported as published
  });
  it("re-checks claims at send time: an edited caption with an invented price is blocked", async () => {
    const w = world({ item: { captions: { facebook: "Roof repair only $49 this week in Austin", instagram: "Roof repair only $49 this week" } } }); const { d, g } = mk(w);
    await organicPublishTick(d);
    expect(g.calls).toHaveLength(0);
    expect(w.contentItem.rows[0]).toMatchObject({ status: "failed" });
    expect(w.contentItem.rows[0]!.error).toMatch(/claims check/);
  });
  it("a slot missed by more than a day is not posted late", async () => {
    const w = world({ item: { scheduledFor: new Date(NOW.getTime() - 30 * 3_600_000) } }); const { d, g } = mk(w);
    await organicPublishTick(d);
    expect(g.calls).toHaveLength(0);
    expect(w.contentItem.rows[0]!.status).toBe("failed");
  });
});

describe("organic insights tick", () => {
  it("reads insights only with the scope; measured data only", async () => {
    const w = world(); await organicPublishTick(mk(w).d);
    w.contentPost.rows.forEach((p) => { p.createdAt = new Date(NOW.getTime() - 2 * 86_400_000); });
    const { d, g } = mk(w, graph(), { now: NOW });
    const r = await organicInsightsTick(d);
    expect(r.measured).toBe(2);
    expect(w.contentInsight.rows).toHaveLength(2);
    expect(g.calls.some((c) => c.url.includes("PAGE_TOKEN") || c.url.includes("access_token=PAGE_TOKEN"))).toBe(true);
    // without the insights scopes nothing is read or invented
    const w2 = world({ conn: { grantedScopes: SCOPES.filter((s) => !s.includes("insights")) } }); await organicPublishTick(mk(w2).d);
    w2.contentPost.rows.forEach((p) => { p.createdAt = new Date(NOW.getTime() - 2 * 86_400_000); });
    const m2 = mk(w2, graph()); const r2 = await organicInsightsTick(m2.d);
    expect(r2).toMatchObject({ measured: 0 });
    expect(w2.contentInsight.rows).toHaveLength(0);
  });
});

describe("organic plan tick", () => {
  it("dry run plans nothing; live creates approval_pending items from the confirmed brief (never auto when AI review is unavailable)", async () => {
    const w = world({ flag: false, policy: { review: "auto_within_policy", autoAgreedAt: NOW } }); w.contentItem.rows.length = 0;
    const m = mk(w); expect(await organicPlanTick(m.d)).toMatchObject({ dry: true, wouldPlan: 1 });
    expect(w.contentItem.rows).toHaveLength(0);
    const w2 = world({ policy: { review: "auto_within_policy", autoAgreedAt: NOW } }); w2.contentItem.rows.length = 0;
    w2.ad.rows.push({ id: "a1", workspaceId: "w1", status: "ready", headline: "Fast roof repair in Austin", body: null, cta: null, qcReport: { pass: true }, run: { kind: "standard" }, assets: [{ id: "as1", ratio: "1:1", mime: "image/png", storageKey: "ads/a1.png" }] });
    const adFind = w2.ad.findMany; w2.ad.findMany = (async (a: any) => (await adFind(a.where ? { where: { workspaceId: a.where.workspaceId } } : a)).map((r: Row) => ({ ...r }))) as any;
    const m2 = mk(w2); const r = await organicPlanTick(m2.d);
    expect(r.created).toBeGreaterThan(0);
    for (const i of w2.contentItem.rows) { expect(i.status).toBe("approval_pending"); expect(i.approvedAt).toBeNull(); }
    // replanning the same week creates nothing new
    const before = w2.contentItem.rows.length;
    await organicPlanTick(m2.d);
    expect(w2.contentItem.rows.length).toBe(before);
  });
});
