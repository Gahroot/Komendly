import { describe, expect, it } from "vitest";
import { chooseBrandProfile } from "../src/studio/brand-pick";
import { contentAdSites, pickAdImages } from "../src/studio/content-ads";
import { contentAdsBrief } from "../src/studio/brief";

const PROMPT2 = `Let's turn devstorage/capcut-renders/max testimonial komendly.mp4 into an ad.
15–22s, the bridge: "He put in his website. Got 10 ads in minutes. Free."
22–28s, CTA: "Get your free ad pack at komendly.com/free-ads," with the Ozzy end card.
use local project /komendly ozzy branding.
Max Sherrod MaxteriorsLighting.com Birmingham, MI
i want it in both 9:16 and 16:9 for meta ads`;

const at = new Date("2026-11-01");
const profiles = [
  { id: "p-komendly", url: "https://komendly.com", updatedAt: at, name: "Komendly" },
  { id: "p-max", url: "https://www.maxteriorslighting.com/", updatedAt: at, name: "Maxteriors Lighting" },
  { id: "p-other", url: "https://otherclient.com", updatedAt: new Date("2026-12-01"), name: "Other" },
];

describe("content ads: which named sites get their real ad images", () => {
  it("prompt-2: Komendly is the brand, MaxteriorsLighting.com is content with its ad pack", () => {
    const choice = chooseBrandProfile(PROMPT2, profiles);
    expect(choice.kind).toBe("named");
    expect(contentAdSites(choice.content, choice.kind === "named" ? choice.profileId : null)).toEqual([{ host: "maxteriorslighting.com", profileId: "p-max" }]);
  });

  it("skips sites without a profile, the brand's own profile and duplicates; caps the count", () => {
    const content = [
      { host: "nope.com", profileId: null },
      { host: "komendly.com", profileId: "p-komendly" },
      { host: "a.com", profileId: "pa" },
      { host: "www-a.com", profileId: "pa" },
      { host: "b.com", profileId: "pb" },
      { host: "c.com", profileId: "pc" },
    ];
    expect(contentAdSites(content, "p-komendly")).toEqual([{ host: "a.com", profileId: "pa" }, { host: "b.com", profileId: "pb" }]);
    expect(contentAdSites([], null)).toEqual([]);
  });

  it("picks one image per ad, 4:5 first and JPEG over PNG", () => {
    const got = pickAdImages([
      { id: "a1", headline: "Light up", assets: [{ ratio: "9:16", storageKey: "k916", mime: "image/jpeg" }, { ratio: "4:5", storageKey: "k45p", mime: "image/png" }, { ratio: "4:5", storageKey: "k45j", mime: "image/jpeg" }] },
      { id: "a2", headline: "Video only", assets: [{ ratio: "9:16", storageKey: "v", mime: "video/mp4" }] },
      { id: "a3", headline: "Square", assets: [{ ratio: "1:1", storageKey: "k11", mime: "image/webp" }] },
    ], 8);
    expect(got).toEqual([
      { adId: "a1", headline: "Light up", ratio: "4:5", key: "k45j", ext: "jpg" },
      { adId: "a3", headline: "Square", ratio: "1:1", key: "k11", ext: "webp" },
    ]);
  });

  it("lists the installed images in the brief, and nothing when there are none", () => {
    const brief = contentAdsBrief([{ host: "maxteriorslighting.com", ads: [{ file: "content/maxteriorslighting.com/ad-1.jpg", headline: "Holiday lights,\n done right", ratio: "4:5" }] }]);
    expect(brief).toContain("## Real ads of the businesses in this video");
    expect(brief).toContain('./content/maxteriorslighting.com/ad-1.jpg (4:5): "Holiday lights, done right"');
    expect(contentAdsBrief([{ host: "x.com", ads: [] }])).toBe("");
  });
});

import { rankShowcaseAds } from "../src/studio/content-ads";
describe("rankShowcaseAds", () => {
  it("puts pictured ads before text-only and typographic-fallback ones, keeping order otherwise", () => {
    const ads = [
      { id: "type", visualBrief: { layout: "minimal_type", fallback: "type" } },
      { id: "photo", visualBrief: { layout: "photo_split", assetKeys: ["a"] } },
      { id: "quote", visualBrief: { layout: "quote_thought", assetKeys: [] } },
      { id: "composed", visualBrief: { layout: "minimal_type", render: { path: "composed" } } },
      { id: "photo2", visualBrief: { layout: "photo_caption", assetKeys: ["b"] } },
    ];
    expect(rankShowcaseAds(ads).map((a) => a.id)).toEqual(["photo", "composed", "photo2", "type", "quote"]);
  });
});
