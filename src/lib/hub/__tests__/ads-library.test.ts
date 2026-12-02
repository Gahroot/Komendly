// The ads library: packs newest first with domain + date, a Download per ad, locked ads without one.
import { describe, expect, it } from "vitest";
import { buildAdsLibrary, type LibraryAdRow, type LibraryRunRow } from "../ads-library";

const run = (id: string, over: Partial<LibraryRunRow> = {}): LibraryRunRow => ({ id, url: "https://www.sweetgreen.com/menu", status: "completed", isTrial: false, createdAt: "2026-11-30T16:44:00.000Z", ...over });
let n = 0;
const ad = (runId: string, index: number, over: Partial<LibraryAdRow> = {}): LibraryAdRow => ({
  id: `ad${++n}`, runId, index, kind: "static", headline: `Headline ${index}`, status: "ready", visualBrief: {}, qcReport: null,
  assets: [{ id: `as${n}-sq`, ratio: "1:1", mime: "image/png" }, { id: `as${n}-45`, ratio: "4:5", mime: "image/png" }], ...over,
});
const build = (runs: LibraryRunRow[], ads: LibraryAdRow[], over: { unlocked?: boolean; freeTrialAds?: number } = {}) => buildAdsLibrary({ runs, ads, unlocked: true, freeTrialAds: 10, ...over });

describe("buildAdsLibrary", () => {
  it("one block per pack, in the order given, with the domain and a short date", () => {
    const packs = build([run("r1"), run("r2", { url: "https://bobs-plumbing.com", createdAt: "2026-11-02T10:00:00.000Z" })], [ad("r1", 0), ad("r2", 0)]);
    expect(packs.map((p) => p.id)).toEqual(["r1", "r2"]);
    expect(packs[0]).toMatchObject({ domain: "sweetgreen.com", dateLabel: "Nov 30", countLabel: "1 ad", href: "/ads/runs/r1" });
    expect(packs[1].domain).toBe("bobs-plumbing.com");
    expect(packs[1].dateLabel).toBe("Nov 2");
  });
  it("thumbnails are the 4:5 preview, the download is the same file, all from the rows given", () => {
    const a = ad("r1", 0);
    const [pack] = build([run("r1")], [a]);
    const five = a.assets.find((x) => x.ratio === "4:5")!.id;
    expect(pack.ads[0].thumbUrl).toBe(`/api/ads/assets/${five}/preview`);
    expect(pack.ads[0].downloadUrl).toBe(`/api/ads/assets/${five}/download`);
    expect(pack.zipUrl).toBe("/api/ads/runs/r1/download");
  });
  it("an edited ad keeps its cache-busting version on the thumbnail", () => {
    const a = ad("r1", 0, { visualBrief: { edits: [{ id: "e9" }] } });
    const [pack] = build([run("r1")], [a]);
    // the version suffix is on the preview (so an edited ad never shows its old picture) and never on the download
    expect(pack.ads[0].thumbUrl).toMatch(/\/preview\?v=e9$/);
    expect(pack.ads[0].downloadUrl).not.toContain("?");
  });
  it("only ready ads, ordered by position, and replaced ads stay hidden", () => {
    const packs = build([run("r1")], [ad("r1", 2), ad("r1", 0), ad("r1", 1, { status: "failed" }), ad("r1", 3, { qcReport: { replacedBy: "x" } })]);
    expect(packs[0].ads.map((a) => a.headline)).toEqual(["Headline 0", "Headline 2"]);
    expect(packs[0].countLabel).toBe("2 ads");
  });
  it("a motion ad downloads its video but shows its poster", () => {
    const m = ad("r1", 0, { kind: "motion", assets: [{ id: "poster1", ratio: "poster", mime: "image/jpeg" }, { id: "vid1", ratio: "9:16", mime: "video/mp4" }] });
    const [pack] = build([run("r1")], [m]);
    expect(pack.ads[0]).toMatchObject({ motion: true, thumbUrl: "/api/ads/assets/poster1/preview", downloadUrl: "/api/ads/assets/vid1/download" });
  });
  it("locked bonus ads and trial ads past the free limit show a picture but have no Download", () => {
    const bonus = ad("r1", 0, { visualBrief: { locked: true, bonusKind: "story" }, assets: [{ id: "pv", ratio: "preview", mime: "image/jpeg" }, { id: "full", ratio: "9:16", mime: "image/png" }] });
    const [pack] = build([run("r1")], [bonus], { unlocked: false });
    expect(pack.ads[0]).toMatchObject({ locked: true, downloadUrl: null, thumbUrl: "/api/ads/assets/pv/preview" });
    expect(pack.zipUrl).toBeNull();
    const many = Array.from({ length: 12 }, (_, i) => ad("t1", i));
    const [trial] = build([run("t1", { isTrial: true })], many, { unlocked: false, freeTrialAds: 10 });
    expect(trial.ads.filter((a) => a.locked)).toHaveLength(2);
    expect(trial.ads.filter((a) => !a.locked && a.downloadUrl)).toHaveLength(10);
    expect(trial.zipUrl).not.toBeNull();
  });
  it("a pack still being made is listed with its plain status; a failed or empty one is left out", () => {
    const packs = build([run("r1", { status: "generating" }), run("r2", { status: "failed" }), run("r3", { status: "completed" })], [ad("r1", 0)]);
    expect(packs.map((p) => p.id)).toEqual(["r1"]);
    expect(packs[0]).toMatchObject({ building: true, statusLabel: "Making your ads" });
    expect(build([run("r1", { status: "generating" })], [])[0].ads).toEqual([]);
  });
  it("no packs: empty list", () => {
    expect(build([], [])).toEqual([]);
  });
});
