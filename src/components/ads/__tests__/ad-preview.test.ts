// "How it will look": the chosen ads as a Facebook feed post and as a Story. Server-rendered markup (no clicks), so the first
// ad and the first available view are what shows. It must not render for ads without a picture, and never claims an exact match.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AdPreview, previewViews } from "../meta-steps/ad-preview";
import type { MetaAdView } from "@/lib/ads/meta/status-types";

type Pv = Pick<MetaAdView, "preview">;
const media = (url: string, isVideo = false) => ({ url, isVideo });
const ad = (over: Partial<MetaAdView> = {}): MetaAdView => ({
  id: "a1", headline: "Fresh ads weekly", body: "Made from your own store.", ctaLabel: "Shop Now",
  preview: { feed: media("/api/ads/assets/f1/preview"), story: media("/api/ads/assets/s1/preview") },
  ...over,
} as MetaAdView);
const render = (ads: MetaAdView[], ratios: string[] = ["4:5", "9:16"]) =>
  renderToStaticMarkup(createElement(AdPreview, { ads, ratios, pageName: "Acme Goods", landingHost: "acme.com" }));

describe("previewViews", () => {
  const both: Pv = { preview: { feed: media("f"), story: media("s") } };
  it("offers a view only when the owner is publishing that size and the ad has it", () => {
    expect(previewViews(both, ["4:5", "9:16"])).toEqual(["feed", "story"]);
    expect(previewViews(both, ["1:1"])).toEqual(["feed"]);
    expect(previewViews(both, ["9:16"])).toEqual(["story"]);
    expect(previewViews(both, [])).toEqual([]);
    expect(previewViews({ preview: { feed: null, story: media("s") } }, ["4:5", "9:16"])).toEqual(["story"]);
    expect(previewViews({ preview: { feed: null, story: null } }, ["4:5", "9:16"])).toEqual([]);
  });
});

describe("AdPreview", () => {
  it("shows the feed post first: page name, Sponsored, the text, the link host and the real button text", () => {
    const html = render([ad()]);
    expect(html).toContain("How it will look");
    expect(html).toContain('data-testid="feed-preview"');
    expect(html).not.toContain('data-testid="story-preview"');
    for (const t of ["Acme Goods", "Sponsored", "Made from your own store.", "acme.com", "Fresh ads weekly", "Shop Now"]) expect(html).toContain(t);
    expect(html).toContain("/api/ads/assets/f1/preview");
  });
  it("offers a Feed / Story switch only when there are two views, and a counter only when there are two ads", () => {
    expect(render([ad()])).toContain("Where it shows");
    expect(render([ad()])).not.toContain("Ad 1 of");
    expect(render([ad(), ad({ id: "a2" })])).toContain("Ad 1 of 2");
    const one = render([ad()], ["4:5"]);
    expect(one).not.toContain("Where it shows");
  });
  it("starts on the Story when that is the only size", () => {
    const html = render([ad()], ["9:16"]);
    expect(html).toContain('data-testid="story-preview"');
    expect(html).not.toContain('data-testid="feed-preview"');
  });
  it("falls back to the headline when the ad has no body text", () => {
    expect(render([ad({ body: null })])).toContain("Fresh ads weekly");
  });
  it("shows a play mark on a video, and nothing at all when no ad has a picture", () => {
    expect(render([ad({ preview: { feed: media("/v", true), story: null } })], ["4:5"])).toContain("<svg");
    expect(render([ad({ preview: { feed: null, story: null } })])).toBe("");
  });
  it("says it is a close idea, not an exact match", () => {
    const html = render([ad()]);
    expect(html).toContain("may crop the picture a little");
    expect(html.toLowerCase()).not.toMatch(/exactly|guarantee|unlimited/);
  });
});
