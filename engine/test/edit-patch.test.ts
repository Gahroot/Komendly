import { describe, expect, it } from "vitest";
import { applyEditPatch } from "../src/jobs/edit-patch";
import { assignLayouts, layoutFeasible } from "../src/jobs/layouts";
import type { AdSpec } from "../../src/lib/ads/contracts";

const spec = { index: 0, kind: "static", awareness: "problem_aware", angle: "a", hook: "h", headline: "Old headline", body: "Old body", cta: "Buy", claims: [], visual: { concept: "c", assetKeys: ["k1"], layout: "minimal_type", generateImagery: false } } as unknown as AdSpec;
const assets = [{ key: "k1", kind: "photo", hasFace: false, width: 1000, height: 800 }, { key: "k2", kind: "product", hasFace: false, width: 900, height: 900 }];
const templates = ["minimal_type", "photo_caption", "offer_card"];

describe("applyEditPatch", () => {
  it("changes text, null clears body/cta, and keeps everything else", () => {
    const r = applyEditPatch({ spec, patch: { headline: "New", body: null, cta: null }, assets, templates });
    expect(r.ok && r.spec.headline).toBe("New");
    expect(r.ok && r.spec.body).toBeUndefined();
    expect(r.ok && r.spec.cta).toBeUndefined();
    expect(r.ok && r.spec.visual.assetKeys).toEqual(["k1"]);
  });
  it("layout must be a known template; image key must exist; image-required layout needs an image", () => {
    expect(applyEditPatch({ spec, patch: { layout: "nope" }, assets, templates })).toEqual({ ok: false, code: "layout_unsupported" });
    expect(applyEditPatch({ spec, patch: { imageKey: "zzz" }, assets, templates })).toEqual({ ok: false, code: "image_missing" });
    expect(applyEditPatch({ spec, patch: { layout: "photo_caption", imageKey: null }, assets, templates })).toEqual({ ok: false, code: "layout_unsupported" });
    const ok = applyEditPatch({ spec, patch: { imageKey: "k2", layout: "photo_caption" }, assets, templates });
    expect(ok.ok && ok.spec.visual.assetKeys).toEqual(["k2", "k1"]);
  });
  it("accent/theme/logo go to overrides; show removes the hide; no-op overrides stay undefined", () => {
    const a = applyEditPatch({ spec, patch: { accent: "#1a73e8", theme: "dark", logo: "hide" }, assets, templates });
    expect(a.ok && a.overrides).toEqual({ accent: "#1A73E8", theme: "dark", logo: "hide" });
    const b = applyEditPatch({ spec, overrides: { logo: "hide" }, patch: { logo: "show" }, assets, templates });
    expect(b.ok && b.overrides).toBeUndefined();
    expect(spec.headline).toBe("Old headline"); // input never mutated
  });
});

describe("layoutFeasible (the planner's rule, exported from jobs/layouts)", () => {
  const a = (key: string, kind: string, over: Partial<{ hasFace: boolean; width: number; height: number }> = {}) => ({ key, kind, hasFace: false, width: 1200, height: 900, ...over });
  it("text layouts need nothing; image layouts need the right kind of usable asset", () => {
    for (const l of ["minimal_type", "quote_thought", "offer_card", "pain_list", "before_after", "founder_note"]) expect(layoutFeasible(l, [])).toBe(true);
    for (const l of ["photo_caption", "photo_fullbleed", "photo_split", "product_spotlight", "ui_card", "screenshot_device", "hero_product", "photo_collage"]) expect(layoutFeasible(l, []), l).toBe(false);
    expect(layoutFeasible("photo_caption", [a("p", "photo")])).toBe(true);
    expect(layoutFeasible("ui_card", [a("p", "photo")])).toBe(false);
    expect(layoutFeasible("ui_card", [a("s", "screenshot")])).toBe(true);
    expect(layoutFeasible("screenshot_device", [a("s", "screenshot", { hasFace: true })])).toBe(false); // face screenshots are not used
    expect(layoutFeasible("product_spotlight", [a("p", "photo")])).toBe(false);
    expect(layoutFeasible("product_spotlight", [a("p", "product")])).toBe(true);
    expect(layoutFeasible("hero_product", [a("p", "photo")])).toBe(true); // any face-free asset
    expect(layoutFeasible("hero_product", [a("p", "photo", { hasFace: true })])).toBe(false);
  });
  it("icons and tiny images do not count; the collage needs three usable assets; before/after needs two photos", () => {
    expect(layoutFeasible("photo_caption", [a("i", "icon")])).toBe(false);
    expect(layoutFeasible("photo_caption", [a("t", "photo", { width: 200, height: 150 })])).toBe(false);
    expect(layoutFeasible("photo_collage", [a("1", "photo"), a("2", "photo")])).toBe(false);
    expect(layoutFeasible("photo_collage", [a("1", "photo"), a("2", "photo"), a("3", "product")])).toBe(true);
    expect(layoutFeasible("photo_before_after", [a("1", "photo")])).toBe(false);
    expect(layoutFeasible("photo_before_after", [a("1", "photo"), a("2", "photo")])).toBe(true);
  });
  it("same answers as assignLayouts: a layout it would place is feasible, one it cannot place is not", () => {
    const only = [a("p", "photo")];
    const spec0 = { ...spec, visual: { ...spec.visual, layout: "ui_card", assetKeys: [] } } as unknown as AdSpec;
    const out = assignLayouts([spec0], { assets: only.map((x) => ({ ...x, sourceUrl: "https://x.com/" + x.key })) as never, proof: [], templates: ["ui_card", "minimal_type", "photo_caption"], imageTemplates: ["photo_caption"] });
    expect(out[0]!.visual.layout).not.toBe("ui_card");
    expect(layoutFeasible("ui_card", only)).toBe(false);
    expect(layoutFeasible(out[0]!.visual.layout, only)).toBe(true);
  });
});

describe("applyEditPatch layout feasibility", () => {
  const all = ["minimal_type", "photo_caption", "offer_card", "ui_card", "screenshot_device", "product_spotlight", "stat_card", "hero_product"];
  const photoOnly = [{ key: "k1", kind: "photo", hasFace: false, width: 1000, height: 800 }];
  it("rejects a layout the brand's assets cannot make, accepts one they can", () => {
    expect(applyEditPatch({ spec, patch: { layout: "ui_card" }, assets: photoOnly, templates: all })).toEqual({ ok: false, code: "layout_unsupported" });
    expect(applyEditPatch({ spec, patch: { layout: "product_spotlight" }, assets: photoOnly, templates: all })).toEqual({ ok: false, code: "layout_unsupported" });
    expect(applyEditPatch({ spec, patch: { layout: "photo_caption" }, assets: photoOnly, templates: all }).ok).toBe(true);
    expect(applyEditPatch({ spec, patch: { layout: "ui_card" }, assets: [...photoOnly, { key: "s", kind: "screenshot", hasFace: false, width: 1600, height: 1000 }], templates: all }).ok).toBe(true);
    expect(applyEditPatch({ spec, patch: { layout: "photo_caption" }, assets: [{ key: "i", kind: "icon", hasFace: false, width: 512, height: 512 }], templates: all })).toEqual({ ok: false, code: "layout_unsupported" });
  });
  it("a photo layout cannot lose its photo; a text layout can", () => {
    const onPhoto = { ...spec, visual: { ...spec.visual, layout: "photo_caption" } } as unknown as AdSpec;
    expect(applyEditPatch({ spec: onPhoto, patch: { imageKey: null }, assets: photoOnly, templates: all })).toEqual({ ok: false, code: "layout_unsupported" });
    const r = applyEditPatch({ spec, patch: { imageKey: null }, assets: photoOnly, templates: all });
    expect(r.ok && r.spec.visual.assetKeys).toEqual([]);
    const both = applyEditPatch({ spec: onPhoto, patch: { imageKey: null, layout: "offer_card" }, assets: photoOnly, templates: all });
    expect(both.ok).toBe(true);
  });
  it("a text-only edit never re-judges the ad's current layout", () => {
    const old = { ...spec, visual: { ...spec.visual, layout: "ui_card" } } as unknown as AdSpec;
    expect(applyEditPatch({ spec: old, patch: { headline: "Hi" }, assets: photoOnly, templates: all }).ok).toBe(true);
    expect(applyEditPatch({ spec: old, patch: { accent: "#C0392B", theme: "dark" }, assets: [], templates: all }).ok).toBe(true);
  });
  it("stat_card needs a real number in the claims", () => {
    expect(applyEditPatch({ spec, patch: { layout: "stat_card" }, assets, templates: all })).toEqual({ ok: false, code: "layout_unsupported" });
    const withNum = { ...spec, claims: [{ claim: "Over 4,000 customers", sourceUrl: "https://x.com" }] } as unknown as AdSpec;
    expect(applyEditPatch({ spec: withNum, patch: { layout: "stat_card" }, assets, templates: all }).ok).toBe(true);
  });
});
