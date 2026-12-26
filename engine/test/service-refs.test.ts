import { describe, expect, it } from "vitest";
import { buildComposedPrompt } from "../src/render/composed/prompt";
import { isServiceBrand, pickAssets } from "../src/render/composed/references";
import { judge, type ReadBack } from "../src/render/composed/verify-text";

const asset = (key: string, kind: string, shows?: string) => ({ key, kind, shows, hasFace: false, width: 1200, height: 800, sourceUrl: "https://x.test/a.jpg", path: "/x" });
const spec = { index: 0, kind: "static", awareness: "problem_aware", angle: "Moving suitcases between hotels", hook: "h", headline: "SLC ski bags need delivery?", cta: "Book", claims: [], visual: { concept: "Suitcases in a van", assetKeys: ["clock"], layout: "photo_split", generateImagery: false } } as never;
const kit = (assets: unknown[]) => ({ brandName: "B", colors: [], fonts: [], logoPath: null, assets }) as never;
const read = { headline: "SLC ski bags need delivery?", cta: "Book", allText: [], incidentalText: [], hasQuoteOrAttribution: false, hasBadgeOrStars: false, hasHumanFace: false, hasThirdPartyBrand: false, hasFrame: false, topLeftEmpty: true, textBoxes: [], screenUi: "none", productNotInReferences: true, hasInventedData: false } as ReadBack;
const allowed = { headline: "SLC ski bags need delivery?", cta: "Book", brandName: "B", productRefs: [{ mediaType: "image/png", base64: "x" }] };

describe("service business references", () => {
  const service = kit([asset("clock", "photo", "Pale yellow wall clock"), asset("van", "photo", "White van loaded with suitcases"), asset("logo", "icon", "White logo")]);
  const store = kit([asset("clock", "photo", "Pale yellow wall clock"), asset("mug", "product", "Blue mug")]);
  it("no product photo and no screenshot = a service", () => {
    expect(isServiceBrand(service)).toBe(true);
    expect(isServiceBrand(store)).toBe(false);
    expect(isServiceBrand(kit([asset("app", "screenshot")]))).toBe(false);
  });
  it("a service only gets photos of what the ad is about; a store keeps all of its photos", () => {
    expect(pickAssets(spec, service).map((a) => a.key)).toEqual(["van"]);
    expect(pickAssets(spec, store).map((a) => a.key).sort()).toEqual(["clock", "mug"]);
  });
  it("suitcases don't fail a service ad, and an invented product still fails a store's", () => {
    expect(judge(read, { ...allowed, service: true })).toEqual([]);
    expect(judge(read, allowed)).toContain("product_not_in_references");
  });
  it("only the store prompt limits products to the references", () => {
    const p = (service: boolean) => buildComposedPrompt({ spec, brand: { brandName: "B", colors: [], fonts: [] }, refLabels: ["real photo"], style: "lean", service });
    expect(p(true)).not.toContain("Show only products");
    expect(p(false)).toContain("Show only products");
  });
});

describe("badges", () => {
  const badge = { ...read, productNotInReferences: false, hasBadgeOrStars: true } as ReadBack;
  it("a mark printed on the real product passes; one drawn into the ad, or with no reference to compare, fails", () => {
    expect(judge({ ...badge, badgeOnlyInReference: true }, allowed)).toEqual([]);
    expect(judge({ ...badge, badgeOnlyInReference: false }, allowed)).toContain("badge or stars");
    expect(judge(badge, allowed)).toContain("badge or stars");
    expect(judge({ ...badge, badgeOnlyInReference: true }, { ...allowed, productRefs: [] })).toContain("badge or stars");
  });
});
