// The last mile of a finished pack (RF-001, RF-005, RF-014, RF-016a): post-download card, guide, copy buttons, picks, expired state.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { AdView, RunView } from "@/lib/ads/run-types";
import { launchGuideSteps } from "@/lib/ads/launch-guide";
import { AdCard } from "../ad-card";
import { AdGallery } from "../ad-gallery";
import { LaunchGuideCard } from "../launch-guide-card";
import { PostNextCard, postNextSteps } from "../post-next-card";

const asset = (id: string) => ({ id, ratio: "4:5" as const, mime: "image/png", width: 1080, height: 1350, previewUrl: `/api/ads/assets/${id}/preview`, downloadUrl: `/api/ads/assets/${id}/download` });
const longBody = "Order tonight and pick it up warm tomorrow morning before work. Made fresh every day by a baker who cares.";
const ad = (i: number, extra: Partial<AdView> = {}): AdView => ({
  id: `ad${i}`, index: i, kind: "static", awareness: i % 2 ? "solution_aware" : "problem_aware", angle: "problem_aware — a hook", headline: `Headline ${i}`, body: longBody, cta: null,
  status: "ready", assets: [asset(`as${i}`)], ...extra,
});
const run = (status: RunView["status"], ads: AdView[], extra: Partial<RunView> = {}): RunView =>
  ({ id: "r1", url: "https://joes.example", status, ads, ratios: ["4:5"], staticCount: 4, motionCount: 0, isTrial: false, bonus: null, confirmedAt: "2026-12-01T10:00:00Z", firstAdAt: "2026-12-01T10:02:38Z", error: null, ...extra }) as unknown as RunView;
const gallery = (r: RunView, props: Record<string, unknown> = {}) => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(AdGallery, { run: r, ...props })));
const src = (f: string) => readFileSync(join(__dirname, "..", f), "utf8");

describe("an ad card on a phone (RF-005)", () => {
  const html = renderToStaticMarkup(createElement(AdCard, { ad: ad(1), ratio: "4:5", runId: "r1", siteUrl: "https://joes.example" }));
  it("shows the caption under the headline, three lines then Show more", () => {
    expect(html.indexOf("Headline 1")).toBeLessThan(html.indexOf("Order tonight"));
    expect(html).toMatch(/<p class="[^"]*line-clamp-3[^"]*">Order tonight/);
    expect(html).toContain("Show more");
  });
  it("has three clean copy buttons and Save to phone, each at least 44px tall", () => {
    for (const label of ["Copy main text", "Copy headline", "Copy my website link", "Save to phone"]) {
      const tag = html.match(new RegExp(`<button[^>]*>(?:(?!</button>).)*${label}`))?.[0] ?? "";
      expect(tag, label).toContain("min-h-11");
    }
    expect(html).not.toMatch(/Copy text|Primary text:|Headline:/);
  });
  it("leaves out the website button when the page has no link, and the main-text button when the ad has no text", () => {
    const bare = renderToStaticMarkup(createElement(AdCard, { ad: ad(1, { body: null }), ratio: "4:5" }));
    expect(bare).not.toContain("Copy my website link");
    expect(bare).not.toContain("Copy main text");
    expect(bare).toContain("Copy headline");
  });
  it("keeps the Download button as it was", () => {
    expect(html).toMatch(/<a [^>]*href="\/api\/ads\/assets\/as1\/download"[^>]*aria-label="Download Headline 1"/);
  });
  it("shows no copy or save buttons on a locked ad", () => {
    const locked = renderToStaticMarkup(createElement(AdCard, { ad: ad(2, { locked: true }), ratio: "4:5" }));
    expect(locked).not.toContain("Copy headline");
    expect(locked).not.toContain("Save to phone");
  });
});

describe("Ozzy's picks (RF-014)", () => {
  const ads = [ad(0), ad(1, { pick: true }), ad(2), ad(3, { pick: true }), ad(4, { pick: true }), ad(5)];
  const html = gallery(run("completed", ads, { staticCount: 6 }));
  it("badges the picked ads with the plain line, and only those", () => {
    expect(html.match(/data-testid="ozzy-pick"/g)).toHaveLength(3);
    expect(html).toContain("Ozzy&#x27;s pick, start here");
    expect(html).not.toMatch(/\bbest\b|guarantee/i);
  });
  it("floats them above the groups, each ad once", () => {
    expect(html.indexOf("Ozzy&#x27;s picks")).toBeLessThan(html.indexOf("Names the problem"));
    expect(html.indexOf("Headline 1")).toBeLessThan(html.indexOf("Headline 0"));
    for (let i = 0; i < 6; i++) expect(html.match(new RegExp(`aria-label="Download Headline ${i}"`, "g")), `ad ${i}`).toHaveLength(1);
  });
  it("shows no picks section when the server marked none", () => {
    expect(gallery(run("completed", [ad(0), ad(1)]))).not.toContain("ozzy-picks");
  });
});

describe("the link to the guide (RF-001)", () => {
  it("is a real, tall button that still points at #launch-guide", () => {
    const html = gallery(run("completed", [ad(0)]));
    expect(html).toMatch(/<a [^>]*href="#launch-guide"[^>]*>How to run these on Facebook<\/a>/);
    const tag = html.match(/<a [^>]*href="#launch-guide"[^>]*>/)?.[0] ?? "";
    expect(tag).toContain("min-h-11");
  });
});

describe("the after-download card (RF-001)", () => {
  it("draws nothing until a download happens", () => {
    expect(renderToStaticMarkup(createElement(PostNextCard, { runId: "r1" }))).toBe("");
    expect(gallery(run("completed", [ad(0)]))).not.toContain("post-next-card");
  });
  it("takes its steps from the guide and has no price, no sales ask and no modal", () => {
    const titles = launchGuideSteps().map((s) => s.title);
    for (const t of postNextSteps()) expect(titles).toContain(t);
    expect(postNextSteps().length).toBeGreaterThanOrEqual(2);
    expect(postNextSteps().length).toBeLessThanOrEqual(3);
    const code = src("post-next-card.tsx");
    expect(code).toContain("Saved. Next: post them.");
    expect(code).toContain("Show me how");
    expect(code).not.toMatch(/\$\d|Dialog|unlock|upgrade|plan/i);
  });
});

describe("the guide on a finished pack (RF-001)", () => {
  it("is open by default and starts with what you need", () => {
    const html = renderToStaticMarkup(createElement(LaunchGuideCard, { runId: "r1", ready: 4, goal: "auto", resolvedGoal: "leads", url: "https://joes.example" }));
    expect(html).toMatch(/<details [^>]*\bopen=""/);
    expect(html.indexOf("Before you start")).toBeLessThan(html.indexOf("Save your ads"));
    expect(html).toContain('href="https://www.facebook.com/pages/create"');
    expect(html).toContain("Pick Leads (Ozzy chose this for your ads)");
    expect(html).toContain("Your website link:");
    expect(html).toContain("Copy my website link");
  });
  it("ends with the way to send Ozzy a screenshot", () => {
    const html = renderToStaticMarkup(createElement(LaunchGuideCard, { runId: "r1", ready: 4 }));
    expect(html).toMatch(/href="\/ads\/coach"[^>]*>.*Send Ozzy a screenshot of your results/);
    expect(html).toContain("Pick Sales if people buy on your website");
    expect(html).not.toContain("Copy my website link");
  });
  it("the pack page no longer closes it", () => {
    expect(src("run-screen.tsx")).not.toContain("defaultOpen={false}");
  });
});

describe("a pack whose free files expired (RF-016a)", () => {
  const expired = run("completed", [ad(0, { assets: [] }), ad(1, { assets: [] })], { expired: true });
  it("says it plainly, with no 'ready', no spinner words, no downloads", () => {
    const html = gallery(expired);
    expect(html).toContain("Your ads have expired");
    expect(html).toContain("These files expired after 35 days.");
    expect(html).not.toMatch(/are ready|Preparing|Making this ad|Download all|sticky-download|How to run these/);
  });
  it("offers a new pack when the $9 unlock is not on sale (it would not bring the files back for them)", () => {
    const html = gallery(expired, { unlockAvailable: false });
    expect(html).toContain("Make a new pack");
    expect(html).not.toContain("Unlock for $9");
  });
  it("offers the $9 unlock only when the server says it is on sale: a buyer's ads are re-created", () => {
    const html = gallery(expired, { unlockAvailable: true, offerReady: true });
    expect(html).toContain("Unlock for $9");
    expect(html).toContain("re-create your ads");
    expect(html).not.toContain("Make a new pack");
  });
  it("a young pack with no files yet still says Preparing (not expired)", () => {
    expect(gallery(run("completed", [ad(0, { assets: [] })]))).toContain("Preparing");
  });
});
