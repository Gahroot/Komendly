import { describe, expect, it } from "vitest";
import { ratioLabel } from "@/lib/ads/run-labels";
import { RATIOS } from "@/lib/ads/contracts";
import { DEMO_SITES, DEMO_SIZES, matchQuestionDemo, STUDIO_SAMPLE } from "../question-demo";

describe("pricing question walkthroughs", () => {
  it.each([
    ["Can I turn my website into an ad pack?", "pack"],
    ["Does Ozzy use our logo from the site?", "pack"],
    ["Can I paste a URL to make ads?", "pack"],
    ["How do I get multiple sizes from my website?", "sizes"],
    ["Can I get square ads AND Stories?", "sizes"],
    ["Is 9 × 16 available?", "sizes"],
    ["Which dimensions work for Instagram ads?", "sizes"],
    ["Can one ad pack do 4:5 and 1x1?", "sizes"],
    ["How does OZZY  Studio work?", "studio"],
    ["Can I make a 9:16 video from my website?", "studio"],
    ["Can I make Instagram Reels?", "studio"],
  ])("%s", (question, topic) => expect(matchQuestionDemo(question)).toBe(topic));

  it.each([
    "", "   ", "What does it cost?", "Can I change plans?", "Do you have a studio in Sydney?",
    "Do credits roll over?", "Can I make ads without a website?", "Can I cancel my video plan?",
    "How do video testimonials work?", "Is the site down?", "Email video@example.test about https://example.test/ads/video",
    "Our company subsidizes a videographer.", "What team sizes are supported?",
  ])("no unrelated walkthrough for %j", (question) => expect(matchQuestionDemo(question)).toBeNull());

  it("uses only the supported ad formats and their product labels", () => {
    expect(DEMO_SIZES.map(s => s.ratio)).toEqual(RATIOS);
    expect(DEMO_SIZES.map(s => ratioLabel(s.ratio))).toEqual(["Feed (4:5)", "Square (1:1)", "Stories (9:16)"]);
  });

  it("keeps examples on fixed local asset paths", () => {
    const media = [STUDIO_SAMPLE.poster, STUDIO_SAMPLE.video, ...DEMO_SITES.flatMap(s => [s.logo, s.image]), ...DEMO_SIZES.map(s => s.image)];
    for (const src of media) expect(src).toMatch(/^\/(ads\/samples|demo-sites|studio-examples)\/[a-z0-9/-]+\.(svg|jpg|mp4)$/);
    for (const site of DEMO_SITES) expect(site.address).toMatch(/\.example$/);
  });
});
