// Ad pack proof fixes (maxteriors, 2 Dec 2026): no muddy-grey cards/panels, the CTA in the brand's vivid accent, and no
// photo repeated within a pack while unused photos remain.
import { describe, expect, it } from "vitest";
import type { AdSpec } from "../../src/lib/ads/contracts";
import { assignLayouts } from "../src/jobs/layouts";
import { photoFallbackSpec } from "../src/render/composed/fallback";
import { AA_TEXT, buildPalette, contrastRatio, isDark, isMuddyGrey } from "../src/render/static/color";
import { goldenCtx } from "../src/render/static/golden-ctx";
import { chooseImages } from "../src/render/static/image-select";
import { logoWantsDark } from "../src/render/static/logo";
import { renderTemplateHtml } from "../src/render/static/templates";
import type { BrandKit } from "../src/render/static/types";

const YELLOW = "#FBB505";
// Maxteriors-like: near-black brand dark, the site's mid grey as "background", the logo's yellow.
const MAX = [{ hex: "#1D1D1B", role: "primary" }, { hex: "#4A4A45", role: "background" }, { hex: YELLOW, role: "accent" }];

/** Every background colour the template's elements paint inline (cards, panels, slots; not the stylesheet's small marks). */
const backgrounds = (html: string) => [...html.matchAll(/style="[^"]*background:\s*(#[0-9A-Fa-f]{6})\b/g)].map((m) => m[1] as string);

describe("surface colour: brand dark, never a muddy grey slab", () => {
  it("replaces a mid-grey page with the brand's own dark and keeps the vivid accent for CTAs", () => {
    const p = buildPalette(MAX);
    expect(isMuddyGrey("#4A4A45")).toBe(true);
    expect(isMuddyGrey("#524F46")).toBe(true);
    expect(isMuddyGrey(YELLOW)).toBe(false);
    expect(p.bg).toBe("#1D1D1B");
    expect(p.dark).toBe(true);
    expect(p.accent).toBe(YELLOW);
    expect(p.accentOnBg).toBe(YELLOW);
    for (const c of [p.bg, p.surface, p.accent]) expect(isMuddyGrey(c)).toBe(false);
  });

  it("deepens a grey page (and a grey accent) when the brand has no dark of its own", () => {
    const p = buildPalette([{ hex: "#4A4A45", role: "background" }, { hex: "#FFFFFF", role: "text" }]);
    expect(isMuddyGrey(p.bg)).toBe(false);
    expect(isDark(p.bg)).toBe(true);
    const g = buildPalette([{ hex: "#6B6B66", role: "primary" }, { hex: "#FFFFFF", role: "background" }]);
    expect(isMuddyGrey(g.accent)).toBe(false);
  });

  it("a light-ink logo with no brand background gets a dark page; brands without that keep white", () => {
    const only = [{ hex: YELLOW, role: "accent" }];
    expect(buildPalette(only).bg).toBe("#FFFFFF");
    const p = buildPalette(only, null, true);
    expect(p.dark).toBe(true);
    expect(isMuddyGrey(p.bg)).toBe(false);
    expect(contrastRatio(YELLOW, p.bg)).toBeGreaterThanOrEqual(AA_TEXT);
    // Yellow + white wordmark on transparency (maxteriors) reads only on dark.
    expect(logoWantsDark({ samples: ["#FBB505", "#FFFFFF", "#FBB505", "#FFFFFF"], vivid: YELLOW })).toBe(true);
    expect(logoWantsDark({ samples: ["#111827", "#1A56DB"], vivid: "#1A56DB" })).toBe(false);
    expect(logoWantsDark({ samples: ["#FFFFFF"], vivid: null, opaque: true })).toBe(false);
  });

  it("photo_caption card and photo_split panel use the brand dark with a yellow CTA", () => {
    const palette = buildPalette(MAX);
    for (const id of ["photo_caption", "photo_split", "photo_collage"]) {
      const html = renderTemplateHtml({ ...goldenCtx(id, "4:5", 0), palette });
      const bgs = backgrounds(html);
      expect(bgs.length, id).toBeGreaterThan(0);
      for (const c of bgs) expect(isMuddyGrey(c), `${id} ${c}`).toBe(false);
      expect(html, id).toContain(`style="color:${YELLOW};`);
    }
    // Over a photo the yellow CTA is measured on the real pixels like the headline.
    const full = renderTemplateHtml({ ...goldenCtx("photo_fullbleed", "4:5", 0), palette });
    expect(full).toMatch(new RegExp(`data-contrast="${YELLOW}" data-cmin="4.5" class="cta`));
  });
});

type Asset = BrandKit["assets"][number];
const asset = (key: string, width: number, height: number, kind: Asset["kind"] = "photo", hasFace = false): Asset =>
  ({ key, kind, width, height, path: "", hasFace, sourceUrl: `https://maxteriorslighting.com/${key}.jpg` });
// One portrait photo (the only full-bleed fit at 4:5) and three landscape ones, as on maxteriorslighting.com.
const TREE = asset("tree", 1067, 1600), HOUSE = asset("house", 1600, 1067), SHOP = asset("shop", 1800, 1100), BISTRO = asset("bistro", 1600, 1200);
const PHOTOS = [TREE, HOUSE, SHOP, BISTRO];

describe("no repeated photo within a pack", () => {
  it("chooseImages gives way when the only full-bleed photo is already shown by another ad", () => {
    expect(chooseImages("photo_caption", PHOTOS, "4:5", [], 0).assets[0]?.key).toBe("tree");
    const c = chooseImages("photo_caption", PHOTOS, "4:5", [], 0, new Set(["tree"]));
    // Another photo that still fills the frame (house keeps 53% at 4:5) or a split box: never the taken tree.
    expect(["photo_caption", "photo_split"]).toContain(c.template);
    expect(c.assets[0]?.key).not.toBe("tree");
    expect(c.assets).toHaveLength(1);
    const s = chooseImages("photo_split", PHOTOS, "4:5", ["house"], 1, new Set(["tree", "house"]));
    expect(["shop", "bistro"]).toContain(s.assets[0]?.key);
    // Every photo taken: reuse is allowed rather than losing the photo.
    expect(chooseImages("photo_split", PHOTOS, "4:5", [], 0, new Set(PHOTOS.map((a) => a.key))).assets).toHaveLength(1);
  });

  it("keeps the planner's copy-matched photo in a split box instead of swapping it for the full-bleed one", () => {
    const c = chooseImages("photo_fullbleed", PHOTOS, "4:5", ["shop"], 0);
    expect(c.template).toBe("photo_split");
    expect(c.assets[0]?.key).toBe("shop");
  });

  it("assignLayouts swaps a planner key another ad already uses", () => {
    const spec = (i: number, key: string, layout: string): AdSpec => ({
      index: i, kind: "static", awareness: "solution_aware", angle: `a${i}`, hook: "h", headline: `Exterior lights ${i}`, cta: "Get a quote", claims: [],
      visual: { concept: "c", assetKeys: [key], layout, generateImagery: false },
    });
    const out = assignLayouts([spec(0, "shop", "photo_split"), spec(1, "house", "photo_split"), spec(2, "shop", "photo_fullbleed"), spec(3, "house", "photo_caption")], { assets: PHOTOS, proof: [] });
    const keys = out.flatMap((s) => s.visual.assetKeys);
    expect(keys).toHaveLength(4);
    expect(new Set(keys).size).toBe(4);
    expect(out[0]?.visual.assetKeys).toEqual(["shop"]);
  });

  it("photoFallbackSpec picks a photo the pack doesn't show yet", () => {
    const s: AdSpec = { index: 0, kind: "static", awareness: "problem_aware", angle: "a", hook: "h", headline: "Roofline lights", claims: [], visual: { concept: "c", assetKeys: [], layout: "quote_thought", generateImagery: false } };
    const imageIds = ["photo_caption", "photo_split", "photo_fullbleed"];
    for (let i = 0; i < 4; i++) {
      const pf = photoFallbackSpec({ ...s, index: i }, { assets: PHOTOS, imageIds, usedAssets: ["tree", "house", "shop"] });
      expect(pf.spec.visual.assetKeys).toEqual(["bistro"]);
    }
  });
});

describe("pack photo exhaustion", () => {
  it("a text ad stays text when every photo is already on another ad; a collage takes only unused photos", () => {
    const s: AdSpec = { index: 0, kind: "static", awareness: "problem_aware", angle: "a", hook: "h", headline: "Roofline lights", claims: [], visual: { concept: "c", assetKeys: [], layout: "stat_card", generateImagery: false } };
    const pf = photoFallbackSpec(s, { assets: PHOTOS, imageIds: ["photo_caption", "photo_split"], usedAssets: PHOTOS.map((a) => a.key) });
    expect(pf.change).toBeNull();
    expect(pf.spec.visual.layout).toBe("stat_card");
    const c = chooseImages("photo_collage", PHOTOS, "4:5", [], 0, new Set(["tree", "house"]));
    expect(c.template).toBe("photo_collage");
    expect(c.assets.map((a) => a.key).sort()).toEqual(["bistro", "shop"]);
    expect(chooseImages("photo_collage", PHOTOS, "4:5", [], 0, new Set(["tree", "house", "shop"])).template).not.toBe("photo_collage");
  });
});
