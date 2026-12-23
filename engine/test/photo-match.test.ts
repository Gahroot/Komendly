// Multi-product stores (23 Dec 2026): ads about a hoodie got bag photos, and "safe" text ads got a random cropped product.
import { describe, expect, it } from "vitest";
import type { AdSpec } from "../../src/lib/ads/contracts";
import { ExtractionSchema } from "../../src/lib/ads/contracts";
import { assignLayouts } from "../src/jobs/layouts";
import { photoMatch } from "../src/jobs/photo-match";
import { swapImage } from "../src/jobs/revise";

const asset = (key: string, shows?: string, width = 1200) => ({ key, sourceUrl: `https://x.com/${key}`, kind: "product" as const, width, height: 1200, hasFace: false, ...(shows ? { shows } : {}) });
const spec = (index: number, headline: string, assetKeys: string[], layout = "product_spotlight"): AdSpec => ({
  index, kind: "static", awareness: "product_aware", angle: headline, hook: headline, headline, cta: "Shop it", claims: [],
  visual: { concept: headline, assetKeys, layout, generateImagery: false },
});

describe("photo matching", () => {
  it("counts shared content words, plural-insensitive; no description scores 0", () => {
    expect(photoMatch("black cat hoodie", "The hoodies cat people wear")).toBe(2);
    expect(photoMatch("canvas tote bag", "The cat hoodie")).toBe(0);
    expect(photoMatch(undefined, "The cat hoodie")).toBe(0);
  });
  it("a failed photo is swapped for the one that shows the ad's product", () => {
    const assets = [asset("bag", "canvas tote bag"), asset("can", "can cooler"), asset("hood", "grey cat hoodie")];
    expect(swapImage(spec(0, "The cat hoodie", ["bag"]), assets, []).visual.assetKeys).toEqual(["hood"]);
  });
  it("without descriptions the swap order is unchanged", () => {
    expect(swapImage(spec(0, "The cat hoodie", ["a"]), [asset("a"), asset("b"), asset("c")], []).visual.assetKeys).toEqual(["b"]);
  });
  it("repeats the right photo rather than using an unrelated unused one", () => {
    const assets = [asset("hood", "grey cat hoodie"), asset("bag", "canvas tote bag", 2000)];
    const out = assignLayouts([spec(0, "The cat hoodie", ["hood"]), spec(1, "Cat hoodie for cold walks", ["hood"])], { assets, proof: [], minDistinct: 1 });
    expect(out.map((s) => s.visual.assetKeys)).toEqual([["hood"], ["hood"]]);
  });
  it("a weak match (same garment type, wrong design) does not replace the right photo", () => {
    const assets = [asset("floral", "beige floral long sleeve blouse"), asset("brown", "plain brown long sleeve shirt", 2000)];
    const h = "Floral blouse, long sleeve, for work";
    expect(assignLayouts([spec(0, h, ["floral"]), spec(1, h, ["floral"])], { assets, proof: [], minDistinct: 1 })[1]?.visual.assetKeys).toEqual(["floral"]);
  });
  it("undescribed photos still never repeat while one is unused", () => {
    const out = assignLayouts([spec(0, "One", ["a"]), spec(1, "Two things", ["a"])], { assets: [asset("a"), asset("b")], proof: [], minDistinct: 1 });
    expect(out.map((s) => s.visual.assetKeys[0])).toEqual(["a", "b"]);
  });
  it("the description survives the shared schema", () => {
    expect(ExtractionSchema.shape.assets.parse([asset("a", "red mug")])[0]?.shows).toBe("red mug");
  });
});
