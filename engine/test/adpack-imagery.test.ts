// Ad pack imagery regression (2 Dec 2026): blocked/empty brand profiles reused, composed vision QC false rejects,
// and fallbacks that dropped to type-only layouts while the brand had real photos.
import { describe, expect, it } from "vitest";
import { brandReextractReason, isChallengeUrl, looksBlockedText } from "../../src/lib/ads/brand-freshness";
import { isChallengePage, sitemapEntries, withoutChallengePages, type CrawlResult } from "../src/jobs/extract/crawl";
import { weeklyReusable } from "../src/jobs/weekly";
import { judge, type ReadBack } from "../src/render/composed/verify-text";
import { buildComposedPrompt, NO_REFS } from "../src/render/composed/prompt";
import { photoFallbackSpec } from "../src/render/composed/fallback";
import { rescueKeepsPhoto } from "../src/jobs/qc";
import { deviceGraphics, isForeignSample, withoutForeignSamples } from "../src/render/static/imagery";

const NOW = new Date("2026-12-02T20:00:00Z");
const DAY = 86_400_000;
// The maxteriors profile from 19 Nov (prod BrandProfile cmwnudn0u00dk4u1n24bqout8).
const maxteriors1119 = {
  url: "https://maxteriorslighting.com/.well-known/sgcaptcha/?r=%2F&y=ipr:1.2.3.4:1795110390.495",
  logoKey: null,
  assets: [],
  audience: "The crawled page states no buyer segments; only the domain maxteriorslighting.com appears.",
  mainOffer: "Not determinable from the crawled content: the only page reached was a robot challenge screen reading 'Checking the site connection security', so no product, service or promise is stated.",
  updatedAt: new Date("2026-11-19T17:46:46Z"),
};
const photo = (key: string, kind = "photo", hasFace = false) => ({ key, kind, hasFace, width: 1200, height: 800 });

describe("stale or blocked brand profiles are re-extracted, not reused", () => {
  it("flags the bot-wall maxteriors profile as blocked (URL and text)", () => {
    expect(brandReextractReason(maxteriors1119, NOW)).toBe("blocked");
    expect(isChallengeUrl(maxteriors1119.url)).toBe(true);
    expect(brandReextractReason({ ...maxteriors1119, url: "https://maxteriorslighting.com/" }, NOW)).toBe("blocked");
  });
  it("re-extracts a profile with no photos and no logo, even a fresh one", () => {
    expect(brandReextractReason({ url: "https://a.test/", logoKey: null, assets: [], mainOffer: "Roof lights", updatedAt: new Date(NOW.getTime() - 3600_000) }, NOW)).toBe("no_imagery");
  });
  it("re-extracts a day-old profile missing photos or logo; keeps a fresh or complete one", () => {
    const base = { url: "https://a.test/", mainOffer: "Roof lights", logoKey: "ws/x/logo.png", assets: [photo("a")] };
    expect(brandReextractReason(base, NOW)).toBeNull();
    expect(brandReextractReason({ ...base, updatedAt: new Date(NOW.getTime() - 30 * DAY) }, NOW)).toBeNull();
    expect(brandReextractReason({ ...base, assets: [], updatedAt: new Date(NOW.getTime() - 2 * DAY) }, NOW)).toBe("missing_imagery");
    expect(brandReextractReason({ ...base, logoKey: null, updatedAt: new Date(NOW.getTime() - 2 * DAY) }, NOW)).toBe("missing_imagery");
    expect(brandReextractReason({ ...base, assets: [], updatedAt: new Date(NOW.getTime() - 3600_000) }, NOW)).toBeNull();
  });
  it("does not mistake a real security business for a bot wall", () => {
    expect(looksBlockedText("Free home security check and camera installs in Austin")).toBe(false);
    expect(looksBlockedText("Locksmith: access denied? We open doors fast.")).toBe(false);
  });
  it("weekly drops re-crawl a blocked extraction instead of reusing it", () => {
    expect(weeklyReusable(maxteriors1119, new Date(NOW.getTime() - 13 * DAY), NOW)).toBe(false);
    expect(weeklyReusable({ url: "https://a.test/", logoKey: "k", assets: [photo("a")], mainOffer: "Roof lights" }, new Date(NOW.getTime() - 13 * DAY), NOW)).toBe(true);
  });
});

describe("crawler: SiteGround challenge and routing around it", () => {
  it("recognises the SiteGround sgcaptcha page by text and by URL", () => {
    expect(isChallengePage({ title: "", text: "Checking the site connection security" })).toBe(true);
    expect(isChallengePage({ title: "Maxteriors", text: "Loading ".repeat(5), url: "https://maxteriorslighting.com/.well-known/sgcaptcha/?r=%2F" })).toBe(true);
    expect(isChallengePage({ title: "Maxteriors", text: "Premium exterior lighting in Metro Detroit. ".repeat(20), url: "https://maxteriorslighting.com/" })).toBe(false);
  });
  it("never keeps a challenge URL as the brand URL", () => {
    const r = { finalUrl: "https://m.test/.well-known/sgcaptcha/?r=%2F", pages: [{ url: "https://m.test/services/", title: "Services", description: "", og: {}, text: "Landscape lighting ".repeat(10) }], colors: [], fonts: [], logo: null, images: [] } as CrawlResult;
    expect(withoutChallengePages(r, "https://m.test/").finalUrl).toBe("https://m.test/services/");
  });
  it("reads pages, child sitemaps and images from a sitemap (same origin only)", () => {
    const xml = `<?xml version="1.0"?><urlset xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
      <url><loc>https://m.test/services/landscape-lighting/</loc><image:image><image:loc>https://m.test/wp-content/uploads/2026/08/Landscape-After.jpg</image:loc></image:image></url>
      <url><loc><![CDATA[https://m.test/about/]]></loc></url><url><loc>https://evil.test/x</loc></url>
      <sitemap><loc>https://m.test/page-sitemap.xml</loc></sitemap></urlset>`;
    const e = sitemapEntries(xml, "https://m.test");
    expect(e.pages).toEqual(["https://m.test/services/landscape-lighting/", "https://m.test/about/"]);
    expect(e.sitemaps).toEqual(["https://m.test/page-sitemap.xml"]);
    expect(e.images).toEqual(["https://m.test/wp-content/uploads/2026/08/Landscape-After.jpg"]);
  });
});

const read: ReadBack = {
  headline: "Can I see my shop's ads before I pay?", cta: "Get free ads →", allText: ["Can I see my shop's ads before I pay?", "Get free ads →"], incidentalText: [],
  hasQuoteOrAttribution: false, hasBadgeOrStars: false, hasHumanFace: false, hasThirdPartyBrand: false, hasFrame: false, topLeftEmpty: true, textBoxes: [],
  screenUi: "none", productNotInReferences: false, hasInventedData: false,
};
const ref = { mediaType: "image/png", base64: "x" };
const allowed = { headline: "Can I see my shop's ads before I pay?", cta: "Get free ads", brandName: "Komendly" };

describe("composed vision QC judges real problems only", () => {
  it("no references at all: a lighting scene is not 'product not in references'", () => {
    expect(judge({ ...read, productNotInReferences: true }, allowed)).toEqual([]);
    expect(judge({ ...read, productNotInReferences: true }, { ...allowed, productRefs: [ref] })).toContain("product_not_in_references");
  });
  it("text that is part of the brand's own reference image is not 'extra text' (komendly og-image, 2 Dec)", () => {
    const r = { ...read, allText: [...read.allText, "Your website in, ready-to-run ads out", "10 free ads · no card"], referenceText: ["Your website in, ready-to-run ads out", "10 free ads · no card"] };
    expect(judge(r, { ...allowed, productRefs: [ref] })).toEqual([]);
  });
  it("still fails invented text, and reference text when no reference was given", () => {
    const r = { ...read, allText: [...read.allText, "Rated #1 by 500 shops"], referenceText: ["Your website in, ready-to-run ads out"] };
    expect(judge(r, { ...allowed, productRefs: [ref] })).toEqual(expect.arrayContaining(['extra text "Rated #1 by 500 shops"', 'number "500" not in brief']));
    const r2 = { ...read, allText: [...read.allText, "10 free ads · no card"], referenceText: ["10 free ads · no card"] };
    expect(judge(r2, allowed)).toContain('extra text "10 free ads · no card"');
  });
  it("UI and charts inside the reproduced screenshot pass; drawn ones still fail", () => {
    const withRef = { ...allowed, screenshotRef: ref, productRefs: [ref] };
    expect(judge({ ...read, hasFakeUi: true, fakeUiOnlyInReference: true, hasInventedData: true, dataOnlyInReference: true }, withRef)).toEqual([]);
    expect(judge({ ...read, hasFakeUi: true, fakeUiOnlyInReference: false }, withRef)).toContain("fake UI element (button/pill/notification)");
    expect(judge({ ...read, hasInventedData: true, dataOnlyInReference: false }, withRef)).toContain("invented chart or data visual");
    expect(judge({ ...read, hasFakeUi: true, fakeUiOnlyInReference: true, hasInventedData: true, dataOnlyInReference: true }, allowed)).toEqual(["fake UI element (button/pill/notification)", "invented chart or data visual"]);
  });
  it("still fails faces, third-party brands and wrong headlines", () => {
    expect(judge({ ...read, hasHumanFace: true, hasThirdPartyBrand: true, headline: "Can I see ads?" }, { ...allowed, productRefs: [ref] })).toEqual(expect.arrayContaining(["human face", "third-party brand prominent", 'headline reads "Can I see ads?"']));
  });
  it("the composed prompt without references asks for the offering itself, not 'only referenced products'", () => {
    const spec = { index: 0, kind: "static", awareness: "problem_aware", angle: "a", hook: "h", headline: "No more ladders", cta: "Get a quote", claims: [], visual: { concept: "lit roofline", assetKeys: [], layout: "", generateImagery: false } } as never;
    const brand = { brandName: "Maxteriors", colors: [], fonts: [] };
    const none = buildComposedPrompt({ spec, brand, refLabels: [], style: "lean" });
    expect(none).toContain(NO_REFS);
    expect(none).not.toMatch(/appear in the references/);
    expect(buildComposedPrompt({ spec, brand, refLabels: ["real photo photo"], style: "lean" })).toMatch(/appear in the references/);
  });
});

const spec = (layout: string, assetKeys: string[] = [], index = 0) =>
  ({ index, kind: "static", awareness: "problem_aware", angle: "a", hook: "h", headline: "No more ladders", cta: "Get a quote", claims: [], visual: { concept: "lit roofline at dusk", assetKeys, layout, generateImagery: false } }) as never;
const IDS = ["photo_fullbleed", "photo_split", "photo_collage", "photo_caption"];

describe("fallback order: real brand photo, then a generated scene, type only on request", () => {
  it("a text layout with no assetKeys becomes a photo layout with a real asset", () => {
    const r = photoFallbackSpec(spec("minimal_type"), { assets: [photo("a"), photo("b")], imageIds: IDS });
    expect(r.change).toBe("photo");
    expect(IDS).toContain(r.spec.visual.layout);
    expect(r.spec.visual.assetKeys).toHaveLength(1);
    expect(r.spec.visual.generateImagery).toBe(false);
  });
  it("spreads across the least-used photo layouts and skips faces and rejected photos", () => {
    const r = photoFallbackSpec(spec("quote_thought"), { assets: [photo("face", "photo", true), photo("off"), photo("ok")], imageIds: IDS, used: ["photo_caption", "photo_caption"], rejected: ["off"] });
    expect(r.spec.visual.layout).toBe("photo_split");
    expect(r.spec.visual.assetKeys).toEqual(["ok"]);
  });
  it("keeps an ad that already shows a real photo", () => {
    expect(photoFallbackSpec(spec("photo_split", ["a"]), { assets: [photo("a")], imageIds: IDS }).change).toBeNull();
  });
  it("no usable photo: a generated scene, not pure type", () => {
    const r = photoFallbackSpec(spec("offer_card"), { assets: [photo("face", "photo", true)], imageIds: [] });
    expect(r.change).toBe("scene");
    expect(r.spec.visual).toMatchObject({ layout: "problem_scene", generateImagery: true, imageryPrompt: "lit roofline at dusk" });
  });
  it("paid rescue keeps the photo unless the picture itself failed or there is none", () => {
    const fails = (...n: string[]) => n.map((name) => ({ name, pass: false }));
    expect(rescueKeepsPhoto(fails("vision_offer_clear", "vision_one_idea"), [photo("a")])).toBe(true);
    expect(rescueKeepsPhoto(fails("vision_image_relevant"), [photo("a")])).toBe(false);
    expect(rescueKeepsPhoto(fails("vision_offer_clear"), [])).toBe(false);
    expect(rescueKeepsPhoto(fails("vision_offer_clear"), [photo("a")], ["a"])).toBe(false);
  });
});

describe("off-topic asset ban", () => {
  it("bans a photo shown as-is, not one only used as a reference for an AI-composed image", async () => {
    const { bansAssetsOnImageFail } = await import("../src/jobs/qc");
    expect(bansAssetsOnImageFail({ render: { path: "template" } }, ["a"])).toBe(true);
    expect(bansAssetsOnImageFail({ render: { path: "composed" } }, ["a"])).toBe(false);
    expect(bansAssetsOnImageFail({}, [])).toBe(false);
  });
});

describe("komendly-style brands: own text-heavy graphics in a device frame, never another brand's sample", () => {
  const kom = [
    { key: "og", kind: "illustration", width: 1200, height: 630, hasFace: false, sourceUrl: "https://www.komendly.com/og-image.png", path: "" },
    { key: "og2", kind: "illustration", width: 1200, height: 630, hasFace: false, sourceUrl: "https://www.komendly.com/opengraph-image?6bc9", path: "" },
    { key: "sample", kind: "photo", width: 640, height: 640, hasFace: false, sourceUrl: "https://www.komendly.com/_next/image?url=%2Fads%2Fsamples%2Fmaxteriors-ad-0.jpg&w=640", path: "" },
  ] as const;
  it("detects the sample ad and drops it when the brand has other images", () => {
    expect(isForeignSample(kom[2])).toBe(true);
    expect(isForeignSample({ sourceUrl: "https://maxteriorslighting.com/wp-content/uploads/2026/07/Christmas-Lights-Troy1.jpg" })).toBe(false);
    expect(withoutForeignSamples([...kom]).map((a) => a.key)).toEqual(["og", "og2"]);
    expect(withoutForeignSamples([kom[2]]).map((a) => a.key)).toEqual(["sample"]); // nothing else: kept (ranked last by being alone)
  });
  it("no real photo: the og banners are device graphics; a brand with photos keeps them out", () => {
    expect(deviceGraphics([...kom] as never[]).map((a: { key: string }) => a.key)).toEqual(["og", "og2"]);
    expect(deviceGraphics([...kom, { key: "p", kind: "photo", width: 2000, height: 1400, hasFace: false, sourceUrl: "https://ex.com/room.jpg", path: "" }] as never[])).toEqual([]);
  });
  it("photo fallback puts the brand's graphic in screenshot_device instead of a generated scene or the sample", () => {
    const r = photoFallbackSpec(spec("quote_thought"), { assets: [...kom], imageIds: ["screenshot_device"] });
    expect(r.change).toBe("photo");
    expect(r.spec.visual).toMatchObject({ layout: "screenshot_device", generateImagery: false });
    expect(["og", "og2"]).toContain((r.spec.visual as { assetKeys: string[] }).assetKeys[0]);
    // a photo layout planned on a banner moves to the device frame too (the renderer would otherwise drop to type)
    const moved = photoFallbackSpec(spec("photo_caption", ["og"]), { assets: [...kom], imageIds: ["screenshot_device"] });
    expect(moved.spec.visual).toMatchObject({ layout: "screenshot_device", assetKeys: ["og"] });
  });
});

describe("fetch-crawl logo (bot-walled homepage)", () => {
  it("takes the header logo <img> (lazy placeholder resolved), not icons or partner badges", async () => {
    const { htmlLogoCandidates } = await import("../src/jobs/extract/crawl");
    const html = `<img fetchpriority="high" width="1435" height="330" src="data:image/gif;base64,R0lGOD" class="attachment-full size-full wp-image-187 ewww_webp" alt="Maxteriors - Exterior Lighting - Logo Web V2" data-src="https://maxteriorslighting.com/wp-content/uploads/2026/07/Maxteriors-Exterior-Lighting-Logo-Web-V2.png"/>
      <img src="/wp-content/uploads/2026/08/We-Serve-Across-Southeast-Michigan-Map-768x689.webp" alt="We Serve Across Southeast Michigan Map"/>
      <img src="/wp-content/uploads/google-review-logo.png" alt="Google reviews logo"/>`;
    expect(htmlLogoCandidates(html, "https://maxteriorslighting.com/locations/")).toEqual(["https://maxteriorslighting.com/wp-content/uploads/2026/07/Maxteriors-Exterior-Lighting-Logo-Web-V2.png"]);
  });
});
