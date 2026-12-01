import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { AdView, RunView } from "@/lib/ads/run-types";
import { AdCard } from "../ad-card";
import { AdGallery } from "../ad-gallery";

const asset = (id: string) => ({ id, ratio: "4:5" as const, mime: "image/png", width: 1080, height: 1350, previewUrl: `/api/ads/assets/${id}/preview`, downloadUrl: `/api/ads/assets/${id}/download` });
const ad = (i: number, extra: Partial<AdView> = {}): AdView => ({
  id: `ad${i}`, index: i, kind: "static", awareness: i % 2 ? "solution_aware" : "problem_aware", angle: "problem_aware — a hook", headline: `Headline ${i}`, body: "Body", cta: null,
  status: "ready", assets: [asset(`as${i}`)], ...extra,
});
const run = (status: RunView["status"], ads: AdView[], extra: Partial<RunView> = {}): RunView =>
  ({ id: "r1", status, ads, ratios: ["4:5"], staticCount: 4, motionCount: 0, isTrial: false, bonus: null, confirmedAt: "2026-12-01T10:00:00Z", firstAdAt: "2026-12-01T10:02:38Z", error: null, ...extra }) as unknown as RunView;
const gallery = (r: RunView) => renderToStaticMarkup(createElement(TooltipProvider, null, createElement(AdGallery, { run: r })));
const src = (f: string) => readFileSync(join(__dirname, "..", f), "utf8");

describe("every ad card has a visible, labelled Download button", () => {
  const html = renderToStaticMarkup(createElement(AdCard, { ad: ad(1), ratio: "4:5", runId: "r1" }));
  it("is a link to the same file, with a text label, full width", () => {
    expect(html).toMatch(/<a [^>]*href="\/api\/ads\/assets\/as1\/download"[^>]*aria-label="Download Headline 1"[^>]*>.*Download<\/a>/);
    const tag = html.match(/<a [^>]*data-testid="ad-download"[^>]*>/)?.[0] ?? "";
    expect(tag).toMatch(/class="[^"]*\bw-full\b/);
  });
  it("sits under the picture, not in the hover-only icon group over it", () => {
    const overlay = html.match(/<div class="absolute right-3 top-3[^>]*>(.*?)<\/div>/)?.[1] ?? "";
    expect(overlay).not.toContain("Download");
    expect(html.indexOf("ad-download")).toBeGreaterThan(html.indexOf("absolute right-3 top-3"));
    expect(html.indexOf("ad-download")).toBeLessThan(html.indexOf("<figcaption"));
  });
  it("a video says it downloads a video", () => {
    const video = ad(2, { kind: "motion", assets: [{ ...asset("v2"), ratio: "9:16" as const, mime: "video/mp4" }] });
    expect(renderToStaticMarkup(createElement(AdCard, { ad: video, ratio: "4:5", runId: "r1" }))).toContain("Download video");
  });
  it("an ad with no file yet (still being made or re-created) offers nothing to download", () => {
    expect(renderToStaticMarkup(createElement(AdCard, { ad: ad(3, { status: "rendering" }), ratio: "4:5" }))).not.toContain("Download");
    expect(renderToStaticMarkup(createElement(AdCard, { ad: ad(4, { assets: [] }), ratio: "4:5" }))).not.toContain("ad-download");
  });
});

describe("a finished pack", () => {
  const html = gallery(run("completed", [ad(0), ad(1), ad(2), ad(3)]));
  it("leads with the count and one big Download all at the top", () => {
    expect(html).toContain("Your 4 ads are ready");
    const first = html.indexOf('href="/api/ads/runs/r1/download"');
    expect(first).toBeGreaterThan(-1);
    expect(first).toBeLessThan(html.indexOf("Headline 0")); // above the first ad
    expect(html).toMatch(/<a [^>]*href="\/api\/ads\/runs\/r1\/download"[^>]*>.*Download all<\/a>/);
  });
  it("has the phone bar: pinned, phones only, clear of the home bar, out of view until the grid is on screen", () => {
    const bar = html.match(/<div[^>]*data-testid="sticky-download"[^>]*>/)?.[0] ?? "";
    expect(bar).toContain("fixed inset-x-0");
    expect(bar).toContain("md:hidden");
    expect(bar).toContain("safe-area-inset-bottom");
    expect(bar).toContain('aria-hidden="true"');
    expect(bar).toContain("z-30"); // below dialogs (z-50) and the buy bar (z-40)
    expect(bar).toContain("bottom-0"); // alone at the bottom
  });
  it("rides above the buy bar when one is pinned, so neither covers the other", () => {
    const stacked = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(AdGallery, { run: run("completed", [ad(0)]), stickyStacked: true })));
    const bar = stacked.match(/<div[^>]*data-testid="sticky-download"[^>]*>/)?.[0] ?? "";
    expect(bar).toContain("bottom-[calc(3.25rem+");
    expect(bar).not.toContain("bottom-0");
  });
  it("has no timer line and no lock-labelled Google button in the hero", () => {
    expect(html).not.toMatch(/First ad in|target|\d:\d\d/);
    expect(html).not.toContain("Run these on Google");
    expect(html).not.toMatch(/Progress|\d+ of \d+ ads ready/);
    expect(src("ad-gallery.tsx")).not.toContain("first-ad-timer");
  });
  it("links to the Facebook guide near the top, in plain words", () => {
    expect(html).toContain('href="#launch-guide"');
    expect(html).toContain("How to run these on Facebook");
    expect(html.indexOf("How to run these on Facebook")).toBeLessThan(html.indexOf("Headline 0"));
  });
  it("keeps one quiet 'Run these ads' section that stays hidden until a tool is switched on", () => {
    expect(html.match(/Run these ads/g)?.length).toBe(1);
    expect(html).toMatch(/<section class="hidden [^"]*has-\[button:enabled\]:block/);
    expect(html).not.toMatch(/one-click/i);
    expect(html.indexOf("Run these ads")).toBeGreaterThan(html.indexOf("Headline 3"));
  });
  it("shows the ads two to a row on phones, in plain group names", () => {
    expect(html).toContain("grid grid-cols-2");
    expect(html).toContain("Names the problem");
    expect(html).not.toMatch(/Problem aware|Solution aware/);
    expect((html.match(/data-testid="ad-download"/g) ?? []).length).toBe(4);
  });
});

describe("a pack that is still being made", () => {
  const html = gallery(run("generating", [ad(0), ad(1, { status: "rendering", assets: [] })], { staticCount: 4 }));
  it("keeps one plain progress line and no clock", () => {
    expect(html).toContain("Building your ads");
    expect(html).toContain("1 of 4 ads ready");
    expect(html).not.toMatch(/First ad in|target|\d:\d\d/);
  });
  it("shows no phone bar and no Facebook guide link yet; the ready ads can already be downloaded", () => {
    expect(html).not.toContain("sticky-download");
    expect(html).not.toContain("How to run these on Facebook");
    expect(html).toContain("Download all");
    expect(html).toContain("Making this ad…");
  });
});

describe("nothing to download yet", () => {
  it("shows no Download all and no bar", () => {
    const html = gallery(run("completed", [ad(0, { assets: [] })]));
    expect(html).not.toContain("Download all");
    expect(html).not.toContain("sticky-download");
  });
  it("an unlocked-ads-only rule is unchanged: locked ads never count as downloadable", () => {
    const html = gallery(run("completed", [ad(0, { locked: true, assets: [] })]));
    expect(html).not.toContain("Download all");
  });
});
