// The five ad-edit routes: who may call them, what they refuse, and exactly what lands on the queue.
// Real route + real workspace guard + real edit-server; mocked: the database, the signed-in user, storage, entitlement, rate limiter.
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({
  user: null as { id: string } | null,
  ads: {} as Record<string, Row>,
  members: new Set<string>(),
  access: { allowed: true, reason: "subscription" } as { allowed: boolean; reason: string },
  rateOk: true,
  rateCalls: [] as Array<[string, number, number]>,
  jobs: [] as Row[],
  run: null as Row | null,
  assets: [] as Row[],
  put: [] as Array<{ key: string; bytes: Uint8Array; mime: string }>,
  txStarted: 0,
}));

vi.mock("@/lib/auth", () => ({ getCurrentUser: vi.fn(async () => h.user) }));
vi.mock("@/lib/ads/edit-access", () => ({ canEditAds: vi.fn(async () => h.access) }));
vi.mock("@/lib/ads/abuse", () => ({
  rateLimit: vi.fn(async (key: string, limit: number, windowSeconds: number) => { h.rateCalls.push([key, limit, windowSeconds]); return h.rateOk; }),
}));
vi.mock("@/lib/ads/storage", () => ({
  presignGet: vi.fn(async (key: string) => `https://signed.example/${key}`),
  putObject: vi.fn(async (key: string, bytes: Uint8Array, mime: string) => { h.put.push({ key, bytes, mime }); }),
}));
vi.mock("@/lib/ads/run-confirm", () => ({ parseExtraction: (v: unknown) => (v && typeof v === "object" ? v : null) }));
vi.mock("@/lib/prisma", () => {
  const adJob = {
    findMany: vi.fn(async ({ where, take }: { where: { adId: string; type: string; status: { in: string[] }; createdAt: { gte: Date } }; take: number }) =>
      h.jobs
        .filter((j) => j.adId === where.adId && j.type === where.type && where.status.in.includes(j.status as string) && (j.createdAt as Date) >= where.createdAt.gte)
        .sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime())
        .slice(0, take)),
    findFirst: vi.fn(async ({ where }: { where: Row }) => h.jobs.find((j) => (Object.keys(where) as string[]).every((k) => j[k] === where[k])) ?? null),
    create: vi.fn(async ({ data }: { data: Row }) => {
      const row = { id: `job${h.jobs.length + 1}`, status: "queued", attempts: 0, result: null, createdAt: new Date(), ...data };
      h.jobs.push(row);
      return { id: row.id };
    }),
  };
  const prisma = {
    ad: { findUnique: vi.fn(async ({ where }: { where: { id: string } }) => (h.ads[where.id] ? { ...h.ads[where.id], assets: h.assets } : null)) },
    adsWorkspaceMember: {
      findUnique: vi.fn(async ({ where }: { where: { workspaceId_userId: { workspaceId: string; userId: string } } }) => {
        const { workspaceId, userId } = where.workspaceId_userId;
        return h.members.has(`${workspaceId}:${userId}`) ? { role: "owner", workspace: { id: workspaceId, adsPlan: "growth", subscriptionStatus: "active" } } : null;
      }),
    },
    adRun: { findUnique: vi.fn(async () => h.run) },
    adAsset: { findMany: vi.fn(async () => h.assets) },
    adJob,
    $executeRaw: vi.fn(async () => { h.txStarted++; return 1; }),
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => cb(prisma)),
  };
  return { prisma };
});

import { buildEditJobPayload, EDIT_ERROR_TEXT, EDIT_JOB_TYPE, parseEditJobPayload } from "@/lib/ads/edit-contract";
import { EDIT_JOB_PRIORITY, EDIT_RATE, EDIT_UPLOAD_RATE, isOwnImageKey } from "@/lib/ads/edit-server";
import { POST as editPost } from "../edit/route";
import { POST as undoPost } from "../edit/undo/route";
import { GET as optionsGet } from "../edit-options/route";
import { POST as imagePost } from "../edit-image/route";
import { GET as jobGet } from "../edit-jobs/[jobId]/route";

const SPEC = { headline: "Fresh bread daily", body: "Baked at 5am.", cta: "Order now", visual: { layout: "minimal_type", assetKeys: [] as string[] } };
const liveBrief = (extra: Row = {}) => ({ render: { path: "template" }, spec: SPEC, ...extra });
const adRow = (over: Row = {}): Row => ({
  id: "ad1", runId: "run1", workspaceId: "ws1", kind: "static", status: "ready",
  headline: "Fresh bread daily", body: "Baked at 5am.", cta: "Order now", visualBrief: liveBrief(), ...over,
});
const ctx = (id = "ad1") => ({ params: Promise.resolve({ id }) });
const jobCtx = (id: string, jobId: string) => ({ params: Promise.resolve({ id, jobId }) });
const json = (body: unknown) => new Request("https://komendly.com/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const PATCH = { headline: "Warm bread, every morning" };

beforeEach(() => {
  h.user = { id: "u1" };
  h.ads = { ad1: adRow(), foreign: adRow({ id: "foreign", workspaceId: "ws2" }) };
  h.members = new Set(["ws1:u1"]);
  h.access = { allowed: true, reason: "subscription" };
  h.rateOk = true; h.rateCalls = []; h.jobs = []; h.put = []; h.txStarted = 0;
  h.run = { extraction: { colors: [{ hex: "#abc", role: "primary" }] }, brandProfile: { colors: [{ hex: "#1a73e8", role: "primary" }, { hex: "#1A73E8", role: "dup" }, { hex: "red", role: "bad" }], assets: [], logoKey: "ws/ws1/brand/logo.png" } };
  h.assets = [{ id: "as1", ratio: "4:5", mime: "image/png", width: 1080, height: 1350 }, { id: "asp", ratio: "preview", mime: "image/jpeg", width: 10, height: 10 }];
});

/** The refusals every route shares (unsigned, foreign, unknown): same expectations for each route. */
type Call = (id?: string) => Promise<Response>;
function sharedRefusals(name: string, call: Call, opts: { entitled: boolean; editableOnly: boolean }) {
  describe(`${name}: access`, () => {
    it("refuses a visitor who is not signed in (401) and queues nothing", async () => {
      const n = h.jobs.length; // the status route starts with one job of its own; a refused call adds none
      h.user = null;
      const res = await call();
      expect(res.status).toBe(401);
      expect((await res.json()).code).toBe("unauthenticated");
      expect(h.jobs).toHaveLength(n);
      expect(h.put).toHaveLength(0);
    });
    it("answers 404 for another workspace's ad, exactly like an unknown id (ids can't be probed)", async () => {
      const n = h.jobs.length; // the status route starts with one job of its own; a refused call adds none
      const foreign = await call("foreign");
      const unknown = await call("nope");
      expect(foreign.status).toBe(404);
      expect(unknown.status).toBe(404);
      expect(await foreign.json()).toEqual(await unknown.json());
      expect(h.jobs).toHaveLength(n);
      expect(h.put).toHaveLength(0);
    });
    it("checks membership in the database: a member of a different workspace gets 404", async () => {
      h.members = new Set(["ws2:u1"]);
      expect((await call()).status).toBe(404);
    });
    if (opts.editableOnly) {
      it("refuses a flat (composed) ad with the plain-words reason and editMode redo", async () => {
      const n = h.jobs.length; // the status route starts with one job of its own; a refused call adds none
        h.ads.ad1 = adRow({ visualBrief: { render: { path: "image" }, spec: SPEC } });
        const res = await call();
        expect(res.status).toBe(409);
        expect(await res.json()).toMatchObject({ code: "not_editable", error: EDIT_ERROR_TEXT.not_editable, editMode: "redo" });
        expect(h.jobs).toHaveLength(n);
      });
      it("refuses a motion ad", async () => {
      const n = h.jobs.length; // the status route starts with one job of its own; a refused call adds none
        h.ads.ad1 = adRow({ kind: "motion" });
        const res = await call();
        expect(res.status).toBe(409);
        expect((await res.json()).code).toBe("not_editable");
        expect(h.jobs).toHaveLength(n);
      });
      it("refuses an ad that is not ready yet", async () => {
      const n = h.jobs.length; // the status route starts with one job of its own; a refused call adds none
        h.ads.ad1 = adRow({ status: "rendering" });
        const res = await call();
        expect(res.status).toBe(409);
        expect((await res.json()).code).toBe("not_ready");
        expect(h.jobs).toHaveLength(n);
      });
    }
    if (opts.entitled) {
      it("refuses a workspace without editing access with 402, a paywall hint and no queue write", async () => {
      const n = h.jobs.length; // the status route starts with one job of its own; a refused call adds none
        h.access = { allowed: false, reason: "none" };
        const res = await call();
        expect(res.status).toBe(402);
        expect(await res.json()).toMatchObject({ code: "edit_locked", reason: "none", upgradeUrl: "/ads/pricing" });
        expect(h.jobs).toHaveLength(n);
        expect(h.put).toHaveLength(0);
        expect(h.rateCalls).toHaveLength(0); // a refused request doesn't use up the hourly allowance
      });
    }
  });
}

describe("POST /api/ads/ads/[id]/edit", () => {
  const call: Call = (id = "ad1") => editPost(json({ patch: PATCH }), ctx(id));
  sharedRefusals("edit", call, { entitled: true, editableOnly: true });

  it("rejects bad input with 400 and queues nothing (empty patch, unknown field, too long, invalid colour, bad JSON)", async () => {
    for (const body of [{ patch: {} }, { patch: { bogus: 1 } }, { patch: { headline: "x".repeat(91) } }, { patch: { accent: "red" } }, { nope: 1 }, { patch: PATCH, extra: true }]) {
      const res = await editPost(json(body), ctx());
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    const bad = await editPost(new Request("https://komendly.com/x", { method: "POST", body: "{not json" }), ctx());
    expect(bad.status).toBe(400);
    expect(h.jobs).toHaveLength(0);
    expect(h.rateCalls).toHaveLength(0);
  });

  it("refuses a photo key from another workspace or one that walks out of its folder (400 image_missing)", async () => {
    for (const imageKey of ["ws/ws2/uploads/x.jpg", "ws/ws1/uploads/../../ws2/uploads/x.jpg", "ws/ws1/other/x.jpg", "uploads/x.jpg", "ws/ws1/secrets/x"]) {
      const res = await editPost(json({ patch: { imageKey } }), ctx());
      expect(res.status, imageKey).toBe(400);
      expect((await res.json()).code).toBe("image_missing");
    }
    expect(h.jobs).toHaveLength(0);
  });

  it("queues one job whose payload is exactly what buildEditJobPayload makes, with the right type, ids and priority", async () => {
    const res = await editPost(json({ patch: { headline: "Warm bread, every morning", cta: null, imageKey: "ws/ws1/uploads/p1.jpg" }, baseEditId: "e_prev" }), ctx());
    expect(res.status).toBe(200);
    const { jobId, editId } = await res.json();
    expect(h.jobs).toHaveLength(1);
    const job = h.jobs[0];
    expect(job.id).toBe(jobId);
    expect(job).toMatchObject({ type: EDIT_JOB_TYPE, adId: "ad1", runId: "run1", workspaceId: "ws1", priority: EDIT_JOB_PRIORITY, maxAttempts: 2 });
    expect(EDIT_JOB_PRIORITY).toBe(150);
    const expected = buildEditJobPayload({ adId: "ad1", editId, requestedBy: "u1", patch: { headline: "Warm bread, every morning", cta: null, imageKey: "ws/ws1/uploads/p1.jpg" }, baseEditId: "e_prev" });
    expect(job.payload).toEqual(expected);
    expect(parseEditJobPayload(job.payload)).toMatchObject({ adId: "ad1", editId, requestedBy: "u1" });
    expect(editId).toMatch(/^c[a-z0-9]+$/); // safe inside a storage key
    expect(h.txStarted).toBe(1); // checked + inserted under the per-ad lock
  });

  it("stores baseEditId null when the caller sends none, and accepts a brand photo key", async () => {
    const res = await editPost(json({ patch: { imageKey: "ws/ws1/brand/hero.jpg", theme: "dark" } }), ctx());
    expect(res.status).toBe(200);
    expect(h.jobs[0].payload).toMatchObject({ patch: { imageKey: "ws/ws1/brand/hero.jpg", theme: "dark" }, baseEditId: null });
  });

  it("answers 409 edit_in_progress with the running jobId while another edit of this ad is queued or running", async () => {
    for (const status of ["queued", "running"]) {
      h.jobs = [{ id: "busy", type: EDIT_JOB_TYPE, adId: "ad1", status, attempts: 1, maxAttempts: 2, result: null, payload: { editId: "e1" }, createdAt: new Date() }];
      const res = await editPost(json({ patch: PATCH }), ctx());
      expect(res.status, status).toBe(409);
      expect(await res.json()).toMatchObject({ code: "edit_in_progress", jobId: "busy" });
      expect(h.jobs).toHaveLength(1); // nothing new queued
    }
  });

  it("a failed job that the engine will retry still blocks; one that finished with a plain error, a dead one and a stale one don't", async () => {
    const base = { type: EDIT_JOB_TYPE, adId: "ad1", attempts: 1, maxAttempts: 2, result: null, payload: { editId: "e1" }, createdAt: new Date() };
    h.jobs = [{ ...base, id: "retry", status: "failed" }];
    expect((await editPost(json({ patch: PATCH }), ctx())).status).toBe(409);
    for (const finished of [
      { id: "plain", status: "failed", result: { ok: false, editId: "e1", code: "text_too_long", message: "x" } },
      { id: "dead", status: "dead", attempts: 2 },
      { id: "done", status: "succeeded" },
      { id: "stale", status: "running", createdAt: new Date(Date.now() - 11 * 60 * 1000) },
    ]) {
      h.jobs = [{ ...base, ...finished }];
      expect((await editPost(json({ patch: PATCH }), ctx())).status, finished.id).toBe(200);
    }
  });

  it("only blocks on this ad's own jobs", async () => {
    h.jobs = [{ id: "other", type: EDIT_JOB_TYPE, adId: "someone-elses", status: "running", attempts: 1, maxAttempts: 2, result: null, payload: { editId: "e1" }, createdAt: new Date() }];
    expect((await editPost(json({ patch: PATCH }), ctx())).status).toBe(200);
  });

  it("enforces 30 edits per hour per workspace: over the cap is 429 and nothing is queued", async () => {
    h.rateOk = false;
    const res = await editPost(json({ patch: PATCH }), ctx());
    expect(res.status).toBe(429);
    expect((await res.json()).code).toBe("rate_limited");
    expect(h.jobs).toHaveLength(0);
    expect(h.rateCalls).toEqual([["ad_edit:ws1", 30, 3600]]);
    expect(EDIT_RATE).toEqual({ limit: 30, windowSeconds: 3600 });
  });

  it("counts edits per workspace (key carries the workspace id, not the ad or user)", async () => {
    await editPost(json({ patch: PATCH }), ctx());
    expect(h.rateCalls).toEqual([["ad_edit:ws1", 30, 3600]]);
  });
});

describe("POST /api/ads/ads/[id]/edit/undo", () => {
  const withHistory = () => { h.ads.ad1 = { ...h.ads.ad1, visualBrief: { ...(h.ads.ad1.visualBrief as Row), edits: [{ id: "e1" }, { id: "e2" }] } }; };
  const call: Call = (id = "ad1") => { if (id === "ad1") withHistory(); return undoPost(json({}), ctx(id)); };
  sharedRefusals("undo", call, { entitled: true, editableOnly: true });

  it("says there is nothing to undo on an ad that was never edited (409) and queues nothing", async () => {
    const res = await undoPost(json({}), ctx());
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("nothing_to_undo");
    expect(h.jobs).toHaveLength(0);
  });

  it("queues an undo job: payload equals buildEditJobPayload({undo:true}), same type/priority/ids", async () => {
    withHistory();
    const res = await undoPost(json({}), ctx());
    expect(res.status).toBe(200);
    const { jobId, editId } = await res.json();
    const job = h.jobs[0];
    expect(job).toMatchObject({ id: jobId, type: EDIT_JOB_TYPE, adId: "ad1", runId: "run1", workspaceId: "ws1", priority: EDIT_JOB_PRIORITY });
    expect(job.payload).toEqual(buildEditJobPayload({ adId: "ad1", editId, requestedBy: "u1", undo: true }));
    expect(job.payload).toEqual({ adId: "ad1", editId, undo: true, requestedBy: "u1" });
  });

  it("is blocked by an edit in flight (409 with its jobId) and counts toward the same hourly cap", async () => {
    withHistory();
    h.jobs = [{ id: "busy", type: EDIT_JOB_TYPE, adId: "ad1", status: "running", attempts: 1, maxAttempts: 2, result: null, payload: { editId: "e3" }, createdAt: new Date() }];
    const res = await undoPost(json({}), ctx());
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "edit_in_progress", jobId: "busy" });
    expect(h.rateCalls).toEqual([["ad_edit:ws1", 30, 3600]]);
  });

  it("429 past the hourly cap", async () => {
    withHistory();
    h.rateOk = false;
    expect((await undoPost(json({}), ctx())).status).toBe(429);
    expect(h.jobs).toHaveLength(0);
  });
});

describe("GET /api/ads/ads/[id]/edit-options", () => {
  const call: Call = (id = "ad1") => optionsGet(new Request("https://komendly.com/x"), ctx(id));
  sharedRefusals("edit-options", call, { entitled: false, editableOnly: false });

  it("returns the whole editor view in one read: shape, normalised colours, signed own photos only, no-store", async () => {
    h.ads.ad1 = adRow({ visualBrief: liveBrief({ edits: [{ id: "e1" }], overrides: { accent: "#ff0000", theme: "dark", logo: "hide" }, spec: { ...SPEC, visual: { layout: "photo_split", assetKeys: ["ws/ws1/uploads/cur.jpg"] } } }) });
    h.run = {
      extraction: null,
      brandProfile: {
        colors: [{ hex: "#1a73e8", role: "primary" }, { hex: "#1A73E8", role: "dup" }, { hex: "#fa0", role: "accent" }, { hex: "not-a-colour", role: "bad" }],
        assets: [
          { key: "ws/ws1/brand/hero.jpg", kind: "photo", width: 1600, height: 900 },
          { key: "ws/ws2/brand/steal.jpg", kind: "photo", width: 1600, height: 900 },
          { key: "ws/ws1/brand/icon.png", kind: "icon", width: 64, height: 64 },
          { key: "ws/ws1/uploads/../../ws2/x.jpg", kind: "photo", width: 1, height: 1 },
        ],
        logoKey: "ws/ws1/brand/logo.png",
      },
    };
    h.jobs = [{ id: "running1", type: EDIT_JOB_TYPE, adId: "ad1", status: "running", attempts: 1, maxAttempts: 2, result: null, payload: { editId: "e9" }, createdAt: new Date() }];
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const v = await res.json();
    expect(v).toMatchObject({
      adId: "ad1", runId: "run1", workspaceId: "ws1", editMode: "live", status: "ready",
      access: { allowed: true, reason: "subscription" },
      limits: { headline: 90, body: 220, cta: 30 },
      history: { count: 1, latestEditId: "e1", canUndo: true },
      pending: { jobId: "running1", editId: "e9" },
    });
    expect(v.spec).toMatchObject({ headline: "Fresh bread daily", body: "Baked at 5am.", cta: "Order now", layout: "photo_split", imageKeys: ["ws/ws1/uploads/cur.jpg"], overrides: { accent: "#FF0000", theme: "dark", logo: "hide" } });
    expect(v.layouts.length).toBeGreaterThan(5);
    expect(v.layouts[0]).toHaveProperty("id");
    expect(v.brand.colors).toEqual([{ hex: "#1A73E8", role: "primary" }, { hex: "#FFAA00", role: "accent" }]);
    expect(v.brand.hasLogo).toBe(true);
    // current photo first, only this workspace's, signed, no icons, no path tricks
    expect(v.brand.photos.map((p: { key: string }) => p.key)).toEqual(["ws/ws1/uploads/cur.jpg", "ws/ws1/brand/hero.jpg"]);
    expect(v.brand.photos[0]).toMatchObject({ current: true, url: "https://signed.example/ws/ws1/uploads/cur.jpg" });
    expect(v.brand.photos[1]).toMatchObject({ current: false });
    // snapshot: newest files only (no blurred preview row), version-stamped so no cached pre-edit picture is reused
    expect(v.ad.assets).toEqual([{ id: "as1", ratio: "4:5", mime: "image/png", width: 1080, height: 1350, previewUrl: "/api/ads/assets/as1/preview?v=e1", downloadUrl: "/api/ads/assets/as1/download" }]);
  });

  it("a free workspace still gets the options (locked: access.allowed false) so the panel can show the upsell", async () => {
    h.access = { allowed: false, reason: "none" };
    const res = await call();
    expect(res.status).toBe(200);
    expect((await res.json()).access).toEqual({ allowed: false, reason: "none" });
  });

  it("reports editMode redo for a flat ad and none for motion, without refusing (the panel explains)", async () => {
    h.ads.ad1 = adRow({ visualBrief: { render: { path: "image" }, spec: SPEC } });
    expect((await (await call()).json()).editMode).toBe("redo");
    h.ads.ad1 = adRow({ kind: "motion" });
    expect((await (await call()).json()).editMode).toBe("none");
  });

  it("pending is null when nothing is in flight; an ad with no edits cannot undo", async () => {
    const v = await (await call()).json();
    expect(v.pending).toBeNull();
    expect(v.history).toEqual({ count: 0, latestEditId: null, canUndo: false });
    expect(v.ad.assets[0].previewUrl).toBe("/api/ads/assets/as1/preview"); // never edited: no ?v=
  });
});

describe("POST /api/ads/ads/[id]/edit-image", () => {
  const formWith = (file: Blob | string | null, name = "photo.jpg") => {
    const f = new FormData();
    if (file !== null) f.set("file", typeof file === "string" ? file : new File([file], name));
    return f;
  };
  const upload = (form: FormData, id = "ad1") => imagePost(new Request("https://komendly.com/x", { method: "POST", body: form }), ctx(id));
  const jpeg = (w: number, h2: number) => sharp({ create: { width: w, height: h2, channels: 3, background: "#336699" } }).jpeg().toBuffer();
  const call: Call = async (id = "ad1") => upload(formWith(new Blob([await jpeg(800, 800)])), id);
  sharedRefusals("edit-image", call, { entitled: true, editableOnly: true });

  it("stores a cleaned photo under this workspace's uploads folder and returns its key", async () => {
    const res = await upload(formWith(new Blob([await jpeg(1200, 900)])));
    expect(res.status).toBe(200);
    const { imageKey } = await res.json();
    expect(imageKey).toMatch(/^ws\/ws1\/uploads\/c[a-z0-9]+\.jpg$/);
    expect(isOwnImageKey("ws1", imageKey)).toBe(true);
    expect(isOwnImageKey("ws2", imageKey)).toBe(false);
    expect(h.put).toHaveLength(1);
    expect(h.put[0]).toMatchObject({ key: imageKey, mime: "image/jpeg" });
    const meta = await sharp(h.put[0].bytes).metadata();
    expect(meta).toMatchObject({ format: "jpeg", width: 1200, height: 900 });
  });

  it("refuses a missing file (400), a text file posing as a photo (415), SVG (415), a too-small photo (422) and a too-big file (413)", async () => {
    expect((await upload(formWith(null))).status).toBe(400);
    expect((await upload(formWith("just a string"))).status).toBe(400);
    const text = await upload(formWith(new Blob(["hello, not an image"]), "photo.jpg"));
    expect(text.status).toBe(415);
    const svg = await upload(formWith(new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="900" height="900"><rect width="900" height="900"/></svg>']), "logo.svg"));
    expect(svg.status).toBe(415);
    const small = await upload(formWith(new Blob([await jpeg(300, 900)])));
    expect(small.status).toBe(422);
    expect((await small.json()).code).toBe("too_small");
    const big = await upload(formWith(new Blob([Buffer.alloc(8 * 1024 * 1024 + 1)])));
    expect(big.status).toBe(413);
    expect(h.put).toHaveLength(0);
  });

  it("refuses an oversized body from the declared length before reading it", async () => {
    const res = await imagePost(new Request("https://komendly.com/x", { method: "POST", headers: { "content-length": String(9 * 1024 * 1024), "content-type": "multipart/form-data; boundary=x" }, body: "x" }), ctx());
    expect(res.status).toBe(413);
    expect(h.rateCalls).toHaveLength(0);
  });

  it("limits uploads to 40 per hour per workspace (429)", async () => {
    h.rateOk = false;
    const res = await upload(formWith(new Blob([await jpeg(800, 800)])));
    expect(res.status).toBe(429);
    expect(h.rateCalls).toEqual([["ad_edit_upload:ws1", 40, 3600]]);
    expect(EDIT_UPLOAD_RATE).toEqual({ limit: 40, windowSeconds: 3600 });
    expect(h.put).toHaveLength(0);
  });
});

describe("GET /api/ads/ads/[id]/edit-jobs/[jobId]", () => {
  const job = (over: Row = {}): Row => ({ id: "j1", type: EDIT_JOB_TYPE, adId: "ad1", workspaceId: "ws1", status: "queued", attempts: 0, maxAttempts: 2, result: null, payload: { editId: "e1" }, createdAt: new Date(), ...over });
  const call: Call = (id = "ad1") => jobGet(new Request("https://komendly.com/x"), jobCtx(id, "j1"));
  beforeEach(() => { h.jobs = [job()]; });
  sharedRefusals("edit-jobs", call, { entitled: false, editableOnly: false });

  it("404 for a job of another ad, another workspace, or another job type (even for a member)", async () => {
    h.jobs = [job({ adId: "other-ad" })];
    expect((await call()).status).toBe(404);
    h.jobs = [job({ workspaceId: "ws2" })];
    expect((await call()).status).toBe(404);
    h.jobs = [job({ type: "render_static" })];
    expect((await call()).status).toBe(404);
    h.jobs = [];
    expect((await call()).status).toBe(404);
  });

  it("maps queued and running", async () => {
    expect(await (await call()).json()).toEqual({ state: "queued" });
    h.jobs = [job({ status: "running", attempts: 1 })];
    const res = await call();
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({ state: "running" });
  });

  it("done (ok result): returns the result and the ad with its newest files, ?v= stamped", async () => {
    h.ads.ad1 = adRow({ headline: "Old", visualBrief: liveBrief({ edits: [{ id: "e1" }], spec: { ...SPEC, headline: "Warm bread, every morning" } }) });
    h.assets = [{ id: "new1", ratio: "4:5", mime: "image/png", width: 1080, height: 1350 }];
    h.jobs = [job({ status: "succeeded", attempts: 1, result: { ok: true, editId: "e1", version: 3, ratios: ["4:5"] } })];
    const v = await (await call()).json();
    expect(v).toMatchObject({ state: "done", result: { ok: true, editId: "e1", version: 3, ratios: ["4:5"] } });
    expect(v.ad.headline).toBe("Warm bread, every morning");
    expect(v.ad.assets[0]).toMatchObject({ id: "new1", previewUrl: "/api/ads/assets/new1/preview?v=e1" });
  });

  it("done with no result written still reads as done", async () => {
    h.jobs = [job({ status: "succeeded", attempts: 1 })];
    expect((await (await call()).json()).state).toBe("done");
  });

  it("finished with ok:false: failed, with the plain-words text for its code (never the raw engine message)", async () => {
    h.jobs = [job({ status: "succeeded", attempts: 1, result: { ok: false, editId: "e1", code: "text_too_long", message: "engine says: overflow at node 7" } })];
    const v = await (await call()).json();
    expect(v.state).toBe("failed");
    expect(v.error).toBe(EDIT_ERROR_TEXT.text_too_long);
    expect(v.result).toMatchObject({ ok: false, code: "text_too_long" });
    expect(v.ad).toBeUndefined();
    // the same holds when the engine recorded the plain failure on a failed/dead row
    h.jobs = [job({ status: "dead", attempts: 2, result: { ok: false, editId: "e1", code: "image_missing", message: "x" } })];
    expect((await (await call()).json()).error).toBe(EDIT_ERROR_TEXT.image_missing);
  });

  it("failed row that the engine will retry reads as running; one out of attempts (dead) reads as failed", async () => {
    h.jobs = [job({ status: "failed", attempts: 1, maxAttempts: 2 })];
    expect(await (await call()).json()).toEqual({ state: "running" });
    h.jobs = [job({ status: "dead", attempts: 2, maxAttempts: 2 })];
    expect(await (await call()).json()).toEqual({ state: "failed", error: EDIT_ERROR_TEXT.render_failed });
    h.jobs = [job({ status: "failed", attempts: 2, maxAttempts: 2 })];
    expect((await (await call()).json()).state).toBe("failed");
  });
});
