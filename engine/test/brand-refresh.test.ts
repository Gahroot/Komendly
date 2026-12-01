// brand_refresh job ("Update from my website") against an in-memory database and storage with a fake website and a fake AI:
// no network, no browser, no real AI. It may only write BrandProfile fields the owner did NOT edit, never touch an ad run, credits or
// ads, and a site that can't be read leaves the profile exactly as it was.
import { describe, expect, it } from "vitest";
import { BRAND_REFRESH_JOB_PRIORITY, BRAND_REFRESH_JOB_TYPE, BrandRefreshResultSchema, buildBrandRefreshPayload, type BrandRefreshResult } from "../../src/lib/ads/brand-refresh-contract";
import { brandRefreshJob, planRefresh } from "../src/jobs/brand-refresh";
import { SiteUnreachableError } from "../src/jobs/extract/crawl";
import { PermanentJobError } from "../src/jobs/context";
import { BONUS_FLOOR } from "../src/queue/fairness";
import { isHeavyType } from "../src/queue/task-budget";
import { AI_TYPES, HANDLERS, NON_AI_TYPES } from "../src/runner";
import { PAGE_TEXT, SITE, crawlOf, ctxOf, fakeProvider, logoPng, memStorage, reading, strictDb, type Reading } from "./helpers/site-fixtures";

type Row = Record<string, unknown> & { updatedAt: Date };
const savedProfile = (over: Record<string, unknown> = {}): Row => ({
  id: "b1", workspaceId: "w1", domain: "brightsmile.com", url: SITE, name: "Old Name",
  colors: [{ hex: "#111111", role: "primary" }], fonts: [], logoKey: null, assets: [],
  audience: "Old audience", mainOffer: "Old offer", landingPage: null, voice: "Old voice",
  pains: [], proof: [], facts: [{ claim: "Founded in 1999", sourceUrl: SITE, quote: "Founded in 1999." }],
  userEdited: {}, createdAt: new Date("2026-10-01T00:00:00Z"), updatedAt: new Date("2026-11-01T00:00:00Z"), ...over,
}) as Row;

function world(profile: Row | null, r: Reading = reading()) {
  const row = profile ? { ...profile } : null;
  const flags: unknown[] = [];
  const writes: Array<Record<string, unknown>> = [];
  const { db, touched } = strictDb({
    brandProfile: {
      findUnique: async ({ where }: { where: { id: string } }) => (row && where.id === row.id ? structuredClone(row) : null),
      updateMany: async ({ where, data }: { where: { id: string; updatedAt?: Date }; data: Record<string, unknown> }) => {
        if (!row || where.id !== row.id || (where.updatedAt && where.updatedAt.getTime() !== row.updatedAt.getTime())) return { count: 0 };
        writes.push(data);
        Object.assign(row, data, { updatedAt: new Date(row.updatedAt.getTime() + 1000) });
        return { count: 1 };
      },
    },
    abuseFlag: { create: async (a: unknown) => void flags.push(a) },
  });
  const ai = fakeProvider(r);
  const mem = memStorage();
  return { row, db, touched, flags, writes, ai, mem };
}
type World = ReturnType<typeof world>;

const jobOf = () => ({ type: BRAND_REFRESH_JOB_TYPE, workspaceId: "w1", payload: buildBrandRefreshPayload({ brandId: "b1", refreshId: "r1", requestedBy: "u1" }) as unknown as Record<string, unknown> });
async function run(w: World, crawl: () => unknown) {
  const ctx = ctxOf({ db: w.db, storage: w.mem.store, provider: w.ai.provider, job: jobOf() });
  const res = await brandRefreshJob(ctx, { crawl: (async () => crawl()) as never });
  expect(BrandRefreshResultSchema.safeParse(res).success).toBe(true);
  return res;
}
const okOf = (r: BrandRefreshResult) => {
  if (!r.ok) throw new Error(`expected ok, got ${r.code}`);
  return r;
};

describe("brand_refresh job", () => {
  it("refreshes what the owner did not edit, leaves what they edited, and says which is which", async () => {
    const png = await logoPng();
    const w = world(savedProfile({ userEdited: { mainOffer: "2026-11-02T00:00:00Z", audience: "2026-11-02T00:00:00Z" } }));
    const res = okOf(await run(w, () => crawlOf({ logo: { sourceUrl: `${SITE}logo.png`, bytes: png, mime: "image/png" } })));
    // refreshed: logo, name, colours (the logo's own colour is added), voice, pains, facts (the landing page is the same address as saved)
    expect(res.changed.map((c) => c.field)).toEqual(["logoKey", "name", "colors", "voice", "pains", "facts"]);
    expect(res.changed.find((c) => c.field === "facts")?.label).toBe("3 new facts");
    expect(res.changed.find((c) => c.field === "pains")?.label).toBe("1 new pain");
    expect(res.changed.find((c) => c.field === "logoKey")?.label).toBe("logo");
    // the owner's own words stay, and are listed as kept
    expect(res.kept).toEqual([
      { field: "audience", label: "audience" },
      { field: "mainOffer", label: "offer" },
    ]);
    expect(res.unchanged).toBe(false);
    expect(res.readAt).toBe("2026-12-01T12:00:00.000Z");
    expect(w.row).toMatchObject({ audience: "Old audience", mainOffer: "Old offer", name: "Bright Smile Dental", voice: "Warm and plain-spoken" });
    expect((w.row!.facts as unknown[]).length).toBe(3);
    // exactly one write, and it never carried an edited field, the address, or the edit stamps
    expect(w.writes).toHaveLength(1);
    expect(Object.keys(w.writes[0]!).sort()).toEqual(["colors", "facts", "logoKey", "name", "pains", "voice"]);
    expect(w.row!.userEdited).toEqual({ mainOffer: "2026-11-02T00:00:00Z", audience: "2026-11-02T00:00:00Z" });
    expect(w.row!.url).toBe(SITE);
    // the logo is stored under the brand's own key, nothing run-scoped is written
    const key = w.row!.logoKey as string;
    expect(key).toMatch(/^ws\/w1\/brand\/b1\/logo\/[0-9a-f]{16}\.png$/);
    expect([...w.mem.objects.keys()]).toEqual([key]);
  });

  it("never makes an ad run, uses credits, touches ads or any other table: only the brand profile (and a safety flag) are used", async () => {
    const w = world(savedProfile());
    await run(w, () => crawlOf());
    expect(w.touched).toEqual([]); // no adRun, ad, adJob, creditLedger, adsWorkspace ... were ever reached for
    expect(w.ai.state.calls).toBeGreaterThan(0);
  });

  it("an owner who edited every field loses nothing: the profile is not even written", async () => {
    const stamp = "2026-11-02T00:00:00Z";
    const all = Object.fromEntries(["name", "colors", "fonts", "audience", "mainOffer", "landingPage", "voice", "pains", "proof", "facts"].map((k) => [k, stamp]));
    const w = world(savedProfile({ userEdited: all, pains: [{ text: "Mine", sourceUrl: SITE }], voice: "Mine" }));
    const before = JSON.stringify(w.row);
    const res = okOf(await run(w, () => crawlOf()));
    expect(res.changed).toEqual([]);
    expect(res.unchanged).toBe(true);
    expect(res.kept.map((k) => k.field)).toEqual(["name", "colors", "audience", "mainOffer", "voice", "pains", "facts"]);
    expect(w.writes).toEqual([]);
    expect(JSON.stringify(w.row)).toBe(before);
  });

  it("a website that says the same again changes nothing and says so", async () => {
    const w = world(savedProfile());
    okOf(await run(w, () => crawlOf()));
    const before = JSON.stringify(w.row);
    const res = okOf(await run(w, () => crawlOf()));
    expect(res).toMatchObject({ changed: [], kept: [], unchanged: true });
    expect(JSON.stringify(w.row)).toBe(before);
    expect(w.writes).toHaveLength(1); // only the first read wrote anything
  });

  it("an unreachable website leaves the profile untouched and says why in plain words", async () => {
    const w = world(savedProfile());
    const before = JSON.stringify(w.row);
    const res = await run(w, () => { throw new SiteUnreachableError("crawl failed: browser(3): timeout"); });
    expect(res).toMatchObject({ ok: false, code: "site_unreachable" });
    expect(res.ok === false && res.message).toMatch(/couldn't open brightsmile\.com/);
    expect(res.ok === false && res.message).toMatch(/as you left it/);
    expect(res.ok === false && res.message).not.toMatch(/crawl failed|browser\(/); // no technical detail reaches the customer
    expect(JSON.stringify(w.row)).toBe(before);
    expect(w.writes).toEqual([]);
    expect(w.mem.objects.size).toBe(0);
    expect(w.ai.state.calls).toBe(0);
    expect(w.touched).toEqual([]);
  });

  it("a blocked address (not a public website) is also 'couldn't open', profile untouched", async () => {
    const w = world(savedProfile());
    const res = await run(w, () => { throw Object.assign(new Error("blocked host localhost"), { name: "BlockedUrlError" }); });
    expect(res).toMatchObject({ ok: false, code: "site_unreachable" });
    expect(w.writes).toEqual([]);
  });

  it("a site with almost no text, or one the AI can't make sense of, is 'nothing found' and the profile is untouched", async () => {
    const empty = world(savedProfile());
    expect(await run(empty, () => crawlOf({ pages: [{ url: SITE, title: "", description: "", og: {}, text: "Loading..." }] }))).toMatchObject({ ok: false, code: "nothing_found" });
    expect(empty.writes).toEqual([]);
    expect(empty.ai.state.calls).toBe(0);
    const blank = world(savedProfile(), reading({ strategy: { ...reading().strategy, brandName: " ", mainOffer: "" } }));
    expect(await run(blank, () => crawlOf())).toMatchObject({ ok: false, code: "nothing_found" });
    expect(blank.writes).toEqual([]);
    expect(blank.mem.objects.size).toBe(0);
  });

  it("a website that now opens another address does not overwrite this profile with another site's facts", async () => {
    const w = world(savedProfile());
    const res = await run(w, () => crawlOf({ finalUrl: "https://parked-domain.example/" }));
    expect(res).toMatchObject({ ok: false, code: "site_unreachable" });
    expect(res.ok === false && res.message).toContain("parked-domain.example");
    expect(w.writes).toEqual([]);
  });

  it("never replaces something saved with nothing (no facts read this time, no logo found)", async () => {
    const w = world(savedProfile({ logoKey: "ws/w1/brand/b1/logo/old.png" }), reading({ facts: [], proof: [] }));
    const res = okOf(await run(w, () => crawlOf()));
    expect(res.changed.map((c) => c.field)).not.toContain("facts");
    expect(res.changed.map((c) => c.field)).not.toContain("logoKey");
    expect(w.row!.logoKey).toBe("ws/w1/brand/b1/logo/old.png");
    expect((w.row!.facts as Array<{ claim: string }>).map((f) => f.claim)).toEqual(["Founded in 1999"]);
  });

  it("drops what the website doesn't really say (grounding), keeps the rest", async () => {
    const r = reading();
    r.facts.push({ claim: "Free parking", sourceUrl: SITE, quote: "Free parking for every patient." }); // not on the page
    const w = world(savedProfile(), r);
    okOf(await run(w, () => crawlOf()));
    expect((w.row!.facts as Array<{ claim: string }>).map((f) => f.claim)).toEqual(["Same-day crowns", "Open Saturdays", "Free first check-up for new patients"]);
    expect(PAGE_TEXT).not.toContain("Free parking");
  });

  it("keeps photos saved ads may still use: new photos are added in front of the saved ones", () => {
    const saved = { assets: [{ key: "old1" }, { key: "shared" }], url: SITE };
    const plan = planRefresh(saved, { assets: [{ key: "shared" }, { key: "new1" }] }, new Set());
    expect((plan.update.assets as Array<{ key: string }>).map((a) => a.key)).toEqual(["shared", "new1", "old1"]);
    expect(plan.changed).toEqual([{ field: "assets", label: "1 new photo" }]);
  });

  it("decides on the newest saved copy: an edit saved while the site was being read is not overwritten", async () => {
    const w = world(savedProfile());
    const crawl = () => {
      // the owner saves their own offer in the middle of the read
      Object.assign(w.row!, { mainOffer: "My own offer", userEdited: { mainOffer: "2026-12-01T11:59:00Z" }, updatedAt: new Date("2026-12-01T11:59:00Z") });
      return crawlOf();
    };
    const res = okOf(await run(w, crawl));
    expect(w.row!.mainOffer).toBe("My own offer");
    expect(res.kept.map((k) => k.field)).toContain("mainOffer");
    expect(res.changed.map((c) => c.field)).not.toContain("mainOffer");
  });

  it("lets network trouble through so the runner retries, and refuses a payload it can't read", async () => {
    const w = world(savedProfile());
    await expect(run(w, () => { throw new Error("fetch failed"); })).rejects.toThrow("fetch failed");
    expect(w.writes).toEqual([]);
    const ctx = ctxOf({ db: w.db, storage: w.mem.store, provider: w.ai.provider, job: { type: BRAND_REFRESH_JOB_TYPE, payload: { brandId: "b1" } } });
    await expect(brandRefreshJob(ctx)).rejects.toBeInstanceOf(PermanentJobError);
  });

  it("a profile that is gone, or belongs to another workspace, is a plain failure and nothing is read", async () => {
    const gone = world(null);
    expect(await run(gone, () => crawlOf())).toMatchObject({ ok: false, code: "failed" });
    const foreign = world(savedProfile({ workspaceId: "other" }));
    expect(await run(foreign, () => crawlOf())).toMatchObject({ ok: false, code: "failed" });
    expect(foreign.ai.state.calls).toBe(0);
    expect(foreign.writes).toEqual([]);
  });
});

describe("brand_refresh in the runner", () => {
  it("has a handler, waits for the AI provider like extract, counts as browser work, and ranks below paid work but above bonus work", () => {
    expect(typeof HANDLERS[BRAND_REFRESH_JOB_TYPE]).toBe("function");
    expect(AI_TYPES).toContain(BRAND_REFRESH_JOB_TYPE);
    expect(NON_AI_TYPES).not.toContain(BRAND_REFRESH_JOB_TYPE);
    expect(isHeavyType(BRAND_REFRESH_JOB_TYPE)).toBe(true); // it launches Chrome like extract: not claimed while the box is short of tasks
    expect(BRAND_REFRESH_JOB_PRIORITY).toBeLessThan(0); // paid run jobs are 10+
    expect(BRAND_REFRESH_JOB_PRIORITY).toBeGreaterThan(BONUS_FLOOR); // not demoted into the unpaid-bonus tier
  });
});
