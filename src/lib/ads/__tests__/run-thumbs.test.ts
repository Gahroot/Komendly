// Home "My latest ads": thumbnails per pack come from rows the runs route already has one query for (no per-card lookups),
// and a locked bonus ad is never one of them.
import { describe, expect, it } from "vitest";
import { pickRunThumbs, RUN_THUMBS_PER_RUN, RUN_THUMBS_RUNS, type ThumbAd } from "../run-thumbs";

const img = (id: string, ratio = "4:5") => ({ id, ratio, mime: "image/png" });
const ad = (runId: string, index: number, assets: ThumbAd["assets"], visualBrief: unknown = null): ThumbAd => ({ runId, index, visualBrief, assets });

describe("pickRunThumbs", () => {
  it("uses the preview route of each pack's first ads, in order, at most three", () => {
    const m = pickRunThumbs([ad("r1", 3, [img("d")]), ad("r1", 0, [img("a")]), ad("r1", 1, [img("b")]), ad("r1", 2, [img("c")])]);
    expect(m.get("r1")).toEqual(["/api/ads/assets/a/preview", "/api/ads/assets/b/preview", "/api/ads/assets/c/preview"]);
    expect(RUN_THUMBS_PER_RUN).toBe(3);
  });
  it("keeps packs apart", () => {
    const m = pickRunThumbs([ad("r1", 0, [img("a")]), ad("r2", 0, [img("x")])]);
    expect(m.get("r1")).toEqual(["/api/ads/assets/a/preview"]);
    expect(m.get("r2")).toEqual(["/api/ads/assets/x/preview"]);
  });
  it("never uses a locked bonus ad, even though its blurred poster exists", () => {
    const locked = { locked: true, bonusKind: "story" };
    const m = pickRunThumbs([ad("r1", 0, [img("p", "preview")], locked), ad("r1", 1, [img("m", "9:16")], { locked: true, bonusKind: "motion" }), ad("r1", 2, [img("real")])]);
    expect(m.get("r1")).toEqual(["/api/ads/assets/real/preview"]);
  });
  it("a pack whose only ads are bonus or have no picture gets no entry (the tile shows its placeholder)", () => {
    const m = pickRunThumbs([ad("r1", 0, [img("p", "preview")], { locked: true, bonusKind: "fresh" }), ad("r2", 0, [{ id: "v", ratio: "9:16", mime: "video/mp4" }]), ad("r3", 0, [])]);
    expect(m.size).toBe(0);
  });
  it("never serves the internal blurred poster of a normal ad", () => {
    const m = pickRunThumbs([ad("r1", 0, [img("p", "preview")])]);
    expect(m.get("r1")).toBeUndefined();
  });
  it("only the newest few packs are looked up", () => {
    expect(RUN_THUMBS_RUNS).toBeLessThanOrEqual(8);
  });
});
