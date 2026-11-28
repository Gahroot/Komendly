// "Download all" for a payer: one missing/broken file never breaks the ZIP, and a pack with no files left sends the browser
// back to the pack page (re-creating state), never a dead "no assets" error.
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  ads: [] as Array<Record<string, unknown>>,
  restoring: new Set<string>(),
  queued: [] as string[],
  missingKeys: new Set<string>(),
  issues: [] as Array<{ name: string; props: Record<string, unknown> }>,
  restoreCalls: [] as Array<{ missing?: Set<string>; source: string }>,
}));
const { AdsHttpError } = vi.hoisted(() => ({
  AdsHttpError: class AdsHttpError extends Error {
    constructor(public status: number, public code: string, message: string) { super(message); }
  },
}));
vi.mock("@/lib/ads/workspace", () => ({
  AdsHttpError,
  requireWorkspaceMember: vi.fn(async () => ({ user: { id: "u1", emailVerifiedAt: null }, workspace: { id: "w1", adsPlan: "trial", subscriptionStatus: "none", suspendedAt: null } })),
  adsErrorResponse: (e: unknown) => (e instanceof AdsHttpError ? Response.json({ error: e.message, code: e.code }, { status: e.status }) : Response.json({ code: "internal" }, { status: 500 })),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    adRun: { findFirstOrThrow: vi.fn(async () => ({ id: "r1", url: "https://acme.com", isTrial: true, createdAt: new Date(), extraction: { brandName: "Acme" }, ads: h.ads })) },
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
  getObjectStreamWithRetry: vi.fn(async (key: string) => {
    if (h.missingKeys.has(key)) throw Object.assign(new Error("gone"), { name: "NoSuchKey" });
    return new Blob([`bytes of ${key}`]).stream();
  }),
}));
vi.mock("@/lib/ads/delivery-server", () => ({
  queueRestore: vi.fn(async (i: { missing?: Set<string>; source: string }) => { h.restoreCalls.push(i); return i.missing ? [...i.missing] : h.queued; }),
  restoringAdIds: vi.fn(async () => h.restoring),
  recordDeliveryIssue: vi.fn(async (name: string, d: { props: Record<string, unknown> }) => { h.issues.push({ name, props: d.props }); }),
}));
// Collect the ZIP entries instead of zipping them.
vi.mock("client-zip", () => ({
  downloadZip: (entries: AsyncIterable<{ name: string; input: unknown }>) => ({
    body: new ReadableStream({ async start(c) { const names: string[] = []; for await (const e of entries) names.push(e.name); c.enqueue(new TextEncoder().encode(JSON.stringify(names))); c.close(); } }),
  }),
}));

import { GET } from "../route";

const asset = (id: string, ratio = "4:5") => ({ id, ratio, storageKey: `k/${id}`, mime: "image/png", width: 1, height: 1 });
const ad = (id: string, index: number, assets: unknown[]) => ({ id, index, status: "ready", kind: "static", awareness: "unaware", headline: "H", body: "B", cta: "C", visualBrief: {}, qcReport: null, assets });
const call = (accept = "*/*") => GET(new Request("https://komendly.com/api/ads/runs/r1/download", { headers: { accept } }), { params: Promise.resolve({ id: "r1" }) });

beforeEach(() => {
  h.ads = []; h.restoring = new Set(); h.queued = []; h.missingKeys = new Set(); h.issues = []; h.restoreCalls = [];
});

describe("GET /api/ads/runs/[id]/download", () => {
  it("a missing object is left out (listed in missing-files.txt), re-rendered and logged; the rest still downloads", async () => {
    h.ads = [ad("a1", 0, [asset("x1")]), ad("a2", 1, [asset("x2")])];
    h.missingKeys.add("k/x2");
    const res = await call();
    expect(res.status).toBe(200);
    const names = JSON.parse(await res.text()) as string[];
    expect(names).toContain("ad-01-unaware-4x5.png");
    expect(names).not.toContain("ad-02-unaware-4x5.png");
    expect(names.at(-1)).toBe("missing-files.txt");
    expect(h.restoreCalls.at(-1)).toMatchObject({ source: "zip_missing_object", missing: new Set(["a2"]) });
    expect(h.issues[0]).toMatchObject({ name: "delivery_zip_partial", props: { missing: ["k/x2"], included: 1 } });
  });

  it("whole pack lost (paid): browser is sent back to the pack page in its re-creating state", async () => {
    h.ads = [ad("a1", 0, [])];
    h.queued = ["a1"];
    h.restoring = new Set(["a1"]);
    const res = await call("text/html,application/xhtml+xml");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://komendly.com/ads/runs/r1?restoring=1");
  });

  it("API clients get 409 restoring instead of no_assets while files are re-created", async () => {
    h.ads = [ad("a1", 0, [])];
    h.queued = ["a1"];
    h.restoring = new Set(["a1"]);
    const res = await call("application/json");
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe("restoring");
  });

  it("all files present: a clean ZIP with no missing-files note", async () => {
    h.ads = [ad("a1", 0, [asset("x1")])];
    const names = JSON.parse(await (await call()).text()) as string[];
    expect(names).toEqual(["ad-text.txt", "ad-01-unaware-4x5.png"]);
    expect(h.issues).toEqual([]);
  });
});
