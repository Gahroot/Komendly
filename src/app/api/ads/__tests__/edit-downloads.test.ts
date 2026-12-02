// After the engine finishes an edit it swaps the ad's AdAsset rows. Downloads must serve the NEW files, never the old ones:
// "Download all" (ZIP) and one-file download both read the rows (and their storage keys) on every request, and no cache sits in front.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Asset = { id: string; adId: string; ratio: string; storageKey: string; mime: string; width: number; height: number };
const h = vi.hoisted(() => ({
  assets: [] as Array<Record<string, unknown>>,
  headline: "Fresh bread daily",
  readKeys: [] as string[],
  zipEntries: [] as Array<{ name: string; text?: string }>,
  restoreCalls: [] as unknown[],
}));
const { AdsHttpError } = vi.hoisted(() => ({
  AdsHttpError: class AdsHttpError extends Error {
    constructor(public status: number, public code: string, message: string, public extra: Record<string, unknown> = {}) { super(message); }
  },
}));

const ws = { id: "w1", adsPlan: "growth", subscriptionStatus: "active", suspendedAt: null };
vi.mock("@/lib/ads/workspace", () => ({
  AdsHttpError,
  requireWorkspaceMember: vi.fn(async (t: { runId?: string; assetId?: string }) => {
    // Same contract as the real guard: an id that no longer exists is a 404.
    if (t.assetId && !h.assets.some((a) => a.id === t.assetId)) throw new AdsHttpError(404, "not_found", "Not found.");
    return { user: { id: "u1", emailVerifiedAt: null }, workspace: ws, role: "owner" };
  }),
  adsErrorResponse: (e: unknown) => (e instanceof AdsHttpError ? Response.json({ error: e.message, code: e.code }, { status: e.status }) : Response.json({ code: "internal" }, { status: 500 })),
}));
const adRow = () => ({ id: "ad1", index: 0, runId: "r1", awareness: "unaware", kind: "static", status: "ready", headline: h.headline, body: "Baked at 5am.", cta: "Order now", visualBrief: {}, qcReport: null, assets: h.assets });
vi.mock("@/lib/prisma", () => ({
  prisma: {
    adRun: { findFirstOrThrow: vi.fn(async () => ({ id: "r1", url: "https://acme.com", isTrial: false, createdAt: new Date(), extraction: { brandName: "Acme" }, ads: [adRow()] })) },
    adAsset: {
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => {
        const a = h.assets.find((x) => x.id === where.id);
        if (!a) throw new Error("No AdAsset found");
        return { ...a, ad: { index: 0, runId: "r1", headline: h.headline, awareness: "unaware", visualBrief: {}, run: { isTrial: false } } };
      }),
    },
    adsBrandingSetting: { findUnique: vi.fn(async () => null) },
  },
}));
vi.mock("@/lib/ads/events", () => ({ trackAdsEvent: vi.fn(async () => undefined) }));
vi.mock("@/lib/ads/bonus-unlock", () => ({ isBonusUnlocked: vi.fn(async () => true), trialLockedIdsForRun: vi.fn(async () => new Set()) }));
vi.mock("@/lib/ads/download-gate-server", () => ({ assertCanDownload: vi.fn() }));
vi.mock("@/lib/growth/systems", () => ({ systemEnabled: vi.fn(async () => false) }));
vi.mock("@/lib/customer-intel/agency-server", () => ({ agencyEnabled: vi.fn(async () => false), isAgencyWorkspace: () => false }));
vi.mock("@/lib/ads/storage", () => ({
  extensionForMime: () => "png",
  objectExists: vi.fn(async () => true),
  presignGet: vi.fn(async (key: string, o: { seconds?: number } = {}) => `https://s3.example/${key}?ttl=${o.seconds ?? 0}`),
  getObjectStreamWithRetry: vi.fn(async (key: string) => { h.readKeys.push(key); return new Blob([`bytes of ${key}`]).stream(); }),
}));
vi.mock("@/lib/ads/delivery-server", () => ({
  queueRestore: vi.fn(async (i: unknown) => { h.restoreCalls.push(i); return []; }),
  restoringAdIds: vi.fn(async () => new Set()),
  recordDeliveryIssue: vi.fn(async () => undefined),
  restoreForMissingAsset: vi.fn(async () => false),
}));
vi.mock("client-zip", () => ({
  downloadZip: (entries: AsyncIterable<{ name: string; input: unknown }>) => ({
    body: new ReadableStream({
      async start(c) {
        for await (const e of entries) h.zipEntries.push({ name: e.name, text: typeof e.input === "string" ? e.input : undefined });
        c.enqueue(new TextEncoder().encode("zip"));
        c.close();
      },
    }),
  }),
}));

import { adsNeedingRestore } from "@/lib/ads/delivery";
import { GET as zipGet } from "../runs/[id]/download/route";
import { GET as fileGet } from "../assets/[id]/download/route";
import { GET as previewGet } from "../assets/[id]/preview/route";

const asset = (id: string, storageKey: string, ratio = "4:5"): Asset => ({ id, adId: "ad1", ratio, storageKey, mime: "image/png", width: 1080, height: 1350 });
const zip = async () => { h.readKeys = []; h.zipEntries = []; const res = await zipGet(new Request("https://komendly.com/api/ads/runs/r1/download"), { params: Promise.resolve({ id: "r1" }) }); await res.text(); return res; };
const file = (id: string) => fileGet(new Request(`https://komendly.com/api/ads/assets/${id}/download`), { params: Promise.resolve({ id }) });
const preview = (id: string, q = "") => previewGet(new Request(`https://komendly.com/api/ads/assets/${id}/preview${q}`), { params: Promise.resolve({ id }) });

beforeEach(() => { h.assets = [asset("x1", "ws/w1/runs/r1/ads/ad1/4x5-v1.png")]; h.headline = "Fresh bread daily"; h.readKeys = []; h.zipEntries = []; h.restoreCalls = []; });

describe("downloads after an edit swaps the ad's files", () => {
  it("Download all (ZIP) reads the files that are in the database right now, every time", async () => {
    const before = await zip();
    expect(h.readKeys).toEqual(["ws/w1/runs/r1/ads/ad1/4x5-v1.png"]);
    expect(before.headers.get("cache-control")).toBe("no-store");
    // engine swaps the rows: same asset id, new file (in place) ...
    h.assets = [asset("x1", "ws/w1/runs/r1/ads/ad1/4x5-v2.png")];
    await zip();
    expect(h.readKeys).toEqual(["ws/w1/runs/r1/ads/ad1/4x5-v2.png"]);
    // ... or old row removed and a new row (new id) created
    h.assets = [asset("x2", "ws/w1/runs/r1/ads/ad1/4x5-v3.png"), asset("x3", "ws/w1/runs/r1/ads/ad1/1x1-v3.png", "1:1")];
    await zip();
    expect(h.readKeys.sort()).toEqual(["ws/w1/runs/r1/ads/ad1/1x1-v3.png", "ws/w1/runs/r1/ads/ad1/4x5-v3.png"]);
    expect(h.readKeys.some((k) => k.endsWith("v1.png") || k.endsWith("v2.png"))).toBe(false);
    // every "does this ad need a re-render?" check saw an ad that has its files: no restore is ever queued by an edit
    for (const call of h.restoreCalls as Array<{ ads: Array<Parameters<typeof adsNeedingRestore>[0][number]> }>) expect(adsNeedingRestore(call.ads)).toEqual([]);
  });

  it("HAZARD (engine contract): a swap that leaves a ready ad with zero AdAsset rows, even briefly, is read as 'files lost' and queues a full re-render", async () => {
    h.assets = [];
    await zipGet(new Request("https://komendly.com/api/ads/runs/r1/download", { headers: { accept: "*/*" } }), { params: Promise.resolve({ id: "r1" }) }).then((r) => r.text()).catch(() => undefined);
    const call = h.restoreCalls.at(-1) as { ads: Array<Parameters<typeof adsNeedingRestore>[0][number]> };
    expect(adsNeedingRestore(call.ads)).toEqual(["ad1"]); // so edit_static must replace the rows in ONE transaction (or update them in place)
  });

  it("the blurred-preview row never goes into the ZIP, edited or not", async () => {
    h.assets = [asset("x2", "k/new-4x5.png"), asset("p1", "k/preview.jpg", "preview")];
    await zip();
    expect(h.readKeys).toEqual(["k/new-4x5.png"]);
  });

  it("single-file download redirects to the file the row points at now (in-place swap: same id, new key)", async () => {
    const first = await file("x1");
    expect(first.status).toBe(302);
    expect(first.headers.get("location")).toContain("ws/w1/runs/r1/ads/ad1/4x5-v1.png");
    expect(first.headers.get("cache-control")).toBe("no-store");
    h.assets = [asset("x1", "ws/w1/runs/r1/ads/ad1/4x5-v2.png")];
    const second = await file("x1");
    expect(second.headers.get("location")).toContain("ws/w1/runs/r1/ads/ad1/4x5-v2.png");
    expect(second.headers.get("location")).not.toContain("v1.png");
  });

  it("single-file download of a row the engine removed is a clean 404 (never the old picture); the new row serves the new file", async () => {
    h.assets = [asset("x2", "ws/w1/runs/r1/ads/ad1/4x5-v2.png")]; // x1 was replaced by x2
    const gone = await file("x1");
    expect(gone.status).toBe(404);
    expect((await gone.json()).code).toBe("not_found");
    const fresh = await file("x2");
    expect(fresh.status).toBe(302);
    expect(fresh.headers.get("location")).toContain("4x5-v2.png");
  });

  it("preview: the ?v=<edit id> cache-buster is ignored by the route and the redirect points at the current file", async () => {
    h.assets = [asset("x1", "ws/w1/runs/r1/ads/ad1/4x5-v2.png")];
    const res = await preview("x1", "?v=c1abc");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toContain("4x5-v2.png");
    // the redirect may be cached for 5 minutes by the browser, which is why an edited ad's preview URL carries a new ?v= each time
    expect(res.headers.get("cache-control")).toBe("private, max-age=300");
  });

  it("the ZIP puts files in size folders named after the headline, and ad-text.txt uses the same names", async () => {
    h.assets = [asset("x1", "k/4x5.png", "4:5"), asset("x2", "k/9x16.png", "9:16")];
    await zip();
    const names = h.zipEntries.map((e) => e.name);
    expect(names).toEqual(["ad-text.txt", "Feed-4x5/fresh-bread-daily.png", "Stories-9x16/fresh-bread-daily.png"]);
    const text = h.zipEntries.find((e) => e.name === "ad-text.txt")?.text ?? "";
    expect(text).toContain("START HERE");
    expect(text).toContain("--- Feed-4x5/fresh-bread-daily.png, Stories-9x16/fresh-bread-daily.png");
  });

  it("the ZIP's ad-text.txt comes from the Ad row's text columns: the engine must update them with the edit", async () => {
    await zip();
    const before = h.zipEntries.find((e) => e.name === "ad-text.txt")?.text ?? "";
    expect(before).toContain("Fresh bread daily");
    h.headline = "Warm bread, every morning"; // what the engine's edit job must write alongside the spec
    await zip();
    const after = h.zipEntries.find((e) => e.name === "ad-text.txt")?.text ?? "";
    expect(after).toContain("Warm bread, every morning");
    expect(after).not.toContain("Fresh bread daily");
  });
});
