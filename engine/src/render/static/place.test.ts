// Photo placement: focal/face-aware cover, no zoom past half the image, no upscaling past 1.5x, page screenshots top-anchored.
import type { Browser } from "playwright";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chooseImages, fitCost } from "./image-select";
import { MAX_UPSCALE, fitImage, isLowRes, isPageScreenshot, parsePlaceAttr, placeAttr, type PlaceHint } from "./imagery";
import { splitPhotoBox } from "./layout";
import { launchRenderBrowser } from "./index";
import { placeImages } from "./place-page";
import { goldenCtx } from "./golden-ctx";
import { renderTemplateHtml } from "./templates";
import type { BrandKit } from "./types";

process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";
type Asset = BrandKit["assets"][number];
const asset = (key: string, width: number, height: number, kind: Asset["kind"] = "photo", hasFace = false): Asset => ({ key, kind, width, height, path: "", hasFace, sourceUrl: `https://ex.com/${key}` });
const hint = (x = 0.5, y = 0.5, extra: Partial<PlaceHint> = {}): PlaceHint => ({ focal: { x, y }, faceBox: null, hasFace: false, ...extra });

describe("fitImage", () => {
  it("covers around the focal point (subject off-centre stays in frame)", () => {
    const f = fitImage({ width: 3000, height: 2000 }, hint(0.85, 0.5), 1080, 1080);
    expect(f.mode).toBe("cover");
    if (f.mode !== "cover") return;
    expect(f.window.x + f.window.width).toBeGreaterThanOrEqual(0.85);
    expect(f.window.x).toBeGreaterThan(0.2); // moved right, not the centre crop
  });
  it("never stretches a photo past 1.5x: framed at <= 1.5x native instead", () => {
    const f = fitImage({ width: 500, height: 400 }, hint(), 1080, 620);
    expect(f.mode).toBe("framed");
    if (f.mode !== "framed") return;
    expect(f.scale).toBeLessThanOrEqual(MAX_UPSCALE);
    expect(f.width).toBe(750);
    expect(f.height).toBe(600);
  });
  it("doesn't zoom into a portrait photo set in a wide strip (keeps >= half of it)", () => {
    // 3:4 window photo in the old 1080x620 split band kept 43% of its height: now framed whole.
    expect(fitImage({ width: 1500, height: 2000 }, hint(), 1080, 620).mode).toBe("framed");
    // ...still framed in the tallest 4:5 band (700px would keep 49%); the 9:16 band (1000px) can cover it keeping >= 50%.
    const b45 = splitPhotoBox({ width: 1500, height: 2000 }, "4:5");
    expect(fitImage({ width: 1500, height: 2000 }, hint(), b45.width, b45.height).mode).toBe("framed");
    const box = splitPhotoBox({ width: 1500, height: 2000 }, "9:16");
    const f = fitImage({ width: 1500, height: 2000 }, hint(), box.width, box.height);
    expect(f.mode).toBe("cover");
    if (f.mode === "cover") expect(f.window.height).toBeGreaterThanOrEqual(0.5);
  });
  it("never crops through a face: the face box stays whole and inside its zone, else framed", () => {
    const face = { x: 0.55, y: 0.1, width: 0.2, height: 0.2 };
    const f = fitImage({ width: 2400, height: 1600 }, hint(0.2, 0.8, { hasFace: true, faceBox: face, faceZone: [0, 0.6] }), 1080, 1080);
    expect(f.mode).toBe("cover");
    if (f.mode === "cover") {
      expect(f.window.x).toBeLessThanOrEqual(face.x);
      expect(f.window.x + f.window.width).toBeGreaterThanOrEqual(face.x + face.width);
    }
    expect(fitImage({ width: 2400, height: 1600 }, hint(0.5, 0.5, { hasFace: true, faceBox: { x: 0, y: 0, width: 0.9, height: 0.9 } }), 1080, 1920).mode).toBe("framed");
  });
  it("faces without a known box: only a mild crop, otherwise the whole photo", () => {
    expect(fitImage({ width: 2000, height: 1600 }, hint(0.5, 0.5, { hasFace: true }), 1080, 1080).mode).toBe("cover"); // keeps 80%
    expect(fitImage({ width: 2400, height: 1600 }, hint(0.5, 0.5, { hasFace: true }), 1080, 1080).mode).toBe("framed"); // would keep 67%
  });
  it("page screenshots are top-anchored with their sides kept; app/banner screenshots are not page captures", () => {
    const f = fitImage({ width: 1280, height: 4000 }, hint(0.5, 0, { page: true }), 1000, 700);
    expect(f.mode).toBe("cover");
    if (f.mode === "cover") expect(f.position).toBe("50% 0%");
    expect(fitImage({ width: 1280, height: 1600 }, hint(0.5, 0, { page: true }), 400, 1000).mode).toBe("framed"); // would cut the sides
    expect(isPageScreenshot({ kind: "screenshot", width: 1280, height: 3000 })).toBe(true);
    expect(isPageScreenshot({ kind: "screenshot", width: 1600, height: 900 })).toBe(false);
    expect(isPageScreenshot({ kind: "photo", width: 1000, height: 3000 })).toBe(false);
  });
  it("data-place round-trips", () => {
    const h = hint(0.3, 0.7, { hasFace: true, faceBox: { x: 0.1, y: 0.2, width: 0.3, height: 0.3 }, faceZone: [0, 0.5], page: true });
    const raw = /data-place='([^']*)'/.exec(placeAttr(h))?.[1] ?? "";
    expect(parsePlaceAttr(raw)).toEqual(h);
  });
});

describe("asset choice by box", () => {
  it("full-bleed needs a sharp photo that keeps half its width: landscape photos go to the split at 9:16", () => {
    expect(isLowRes({ width: 1600, height: 1200 }, 1080, 1920)).toBe(true); // 1.6x
    expect(chooseImages("photo_fullbleed", [asset("wide", 3000, 2000)], "9:16", [], 0).template).toBe("photo_split");
    expect(chooseImages("photo_fullbleed", [asset("wide", 3000, 2000), asset("tall", 1400, 2100)], "9:16", [], 0).assets[0]?.key).toBe("tall");
  });
  it("split picks the asset whose shape and size fit its box, preferred keys first by fit", () => {
    const small = asset("small", 600, 450), good = asset("good", 2000, 1400), pano = asset("pano", 3000, 900);
    expect(chooseImages("photo_split", [small, pano, good], "4:5", [], 0).assets[0]?.key).toBe("good");
    expect(chooseImages("photo_split", [small, pano, good], "4:5", ["small", "good"], 0).assets[0]?.key).toBe("good");
    expect(fitCost(small, { width: 1080, height: 700 })).toBeGreaterThan(fitCost(good, { width: 1080, height: 700 }));
  });
  it("split box follows the photo's shape within the text panel's room", () => {
    expect(splitPhotoBox({ width: 1600, height: 1200 }, "4:5")).toEqual({ width: 1080, height: 700, band: true });
    expect(splitPhotoBox({ width: 1920, height: 1080 }, "4:5").height).toBe(608);
    expect(splitPhotoBox({ width: 1600, height: 1200 }, "1:1")).toEqual({ width: 1080, height: 600, band: true });
    expect(splitPhotoBox({ width: 1200, height: 1600 }, "1:1").band).toBe(false);
  });
});

describe("templates hand every photo to the placer", () => {
  it("image templates and real-asset visuals carry data-place; no template hard-codes a top-centre crop on them", () => {
    for (const id of ["photo_fullbleed", "photo_split", "photo_collage", "photo_caption", "photo_before_after", "screenshot_device"]) {
      const html = renderTemplateHtml(goldenCtx(id, "4:5", 0));
      expect(html, id).toContain("data-place=");
      expect(html, id).not.toMatch(/\.(vp|phone) img\{[^}]*object-position:top center/);
    }
    const v = { uri: "data:image/png;base64,iVBORw0KGgo=", hasFace: false, generated: false, fit: "cover" as const, aspect: 1.5, kind: "photo", place: hint(0.7, 0.4) };
    const hero = renderTemplateHtml({ ...goldenCtx("hero_product", "4:5", 0), headline: "Odd length headline!", visual: v });
    expect(hero).toContain("data-place=");
    expect(hero).not.toContain("object-position:top center\"");
    // a photo is never put in a browser frame
    const framed = renderTemplateHtml({ ...goldenCtx("hero_product", "4:5", 0), headline: "Even length headline", visual: v });
    expect(framed).not.toContain('class="device grow"');
    expect(framed).toContain('class="media grow"');
  });
  it("collage gives the big tile the photo closest to its shape", () => {
    const ctx = goldenCtx("photo_collage", "1:1", 0); // 3 tiles: a tall one on the left
    const html = renderTemplateHtml({ ...ctx, images: ctx.images.slice(0, 3).map((m, i) => ({ ...m, uri: `data:image/png;base64,${i}` })) });
    const first = /class="slot" style="left:0px;top:0px[^"]*"><img[^>]*src="([^"]+)"/.exec(html)?.[1];
    expect(first).toBe("data:image/png;base64,2"); // big tile 626x600 gets the square image c (1400x1400), not the 4:3 one listed first
  });
});

describe("in-page placement", () => {
  let browser: Browser;
  beforeAll(async () => { browser = await launchRenderBrowser(); });
  afterAll(async () => { await browser.close(); });
  const png = async (w: number, h: number) => `data:image/png;base64,${(await sharp({ create: { width: w, height: h, channels: 3, background: "#4477aa" } }).png().toBuffer()).toString("base64")}`;

  it("crops a big photo around its focal point and frames a small one on a blurred backdrop", async () => {
    const page = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
    const big = await png(3000, 2000), small = await png(400, 300);
    await page.setContent(`<style>body{margin:0}.box{position:relative;overflow:hidden;width:1080px;height:600px}.box img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}</style>
      <div class="box"><img id="big" src="${big}" ${placeAttr(hint(0.5, 0.9))}/></div><div class="box"><img id="small" src="${small}" ${placeAttr(hint())}/></div>`);
    const r = await placeImages(page);
    expect(r.map((p) => p.mode)).toEqual(["cover", "framed"]);
    const css = await page.evaluate(() => ({
      big: getComputedStyle(document.getElementById("big") as HTMLElement).objectPosition,
      small: [(document.getElementById("small") as HTMLImageElement).clientWidth, (document.getElementById("small") as HTMLImageElement).clientHeight],
      backdrops: document.querySelectorAll(".place-bg img").length,
    }));
    await page.close();
    expect(css.big).toBe("50% 100%"); // focal low in the photo -> window pushed down (not the centre crop)
    expect(css.small).toEqual([600, 450]); // 1.5x of 400x300, not stretched to 1080 wide
    expect(css.backdrops).toBe(1);
  });
});
