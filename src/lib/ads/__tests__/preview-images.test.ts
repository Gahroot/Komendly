import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { nextPreviewStep, PREVIEW_RETRY_DELAYS_MS, retrySrc } from "../media-retry";
import { thumbAssetFor } from "../bonus-access";
import { restoreAllowed } from "../delivery";
import { PreviewImage } from "@/components/ads/ad-media";

describe("retrySrc", () => {
  it("asset route: check=1, then a cache-busting r=<step>", () => {
    expect(retrySrc("/api/ads/assets/a/preview", 1)).toBe("/api/ads/assets/a/preview?check=1");
    expect(retrySrc("/api/ads/assets/a/preview", 3)).toBe("/api/ads/assets/a/preview?check=1&r=3");
  });
  it("other image URLs (gift/email/signed) only get r=<step>", () => {
    expect(retrySrc("/api/ads/gift-public/t/img/a", 0)).toBe("/api/ads/gift-public/t/img/a");
    expect(retrySrc("/api/ads/gift-public/t/img/a", 2)).toBe("/api/ads/gift-public/t/img/a?r=2");
    expect(retrySrc("https://s3.example/x.png?X-Amz-Signature=1", 1)).toBe("https://s3.example/x.png?X-Amz-Signature=1&r=1");
  });
});

describe("nextPreviewStep", () => {
  it("retries with growing delays, then stops (placeholder stays)", () => {
    expect(nextPreviewStep(0)).toEqual({ retry: true, delayMs: 0, step: 1 });
    expect(nextPreviewStep(1)).toEqual({ retry: true, delayMs: PREVIEW_RETRY_DELAYS_MS[1], step: 2 });
    expect(nextPreviewStep(PREVIEW_RETRY_DELAYS_MS.length)).toEqual({ retry: false });
  });
});

describe("PreviewImage (server render)", () => {
  it("shows the Ozzy placeholder and keeps the <img> invisible until it has loaded", () => {
    const html = renderToStaticMarkup(createElement(PreviewImage, { src: "/api/ads/assets/a/preview", alt: "Ad", className: "aspect-[4/5]" }));
    expect(html).toContain("Ozzy is drawing this one");
    expect(html).toMatch(/<img[^>]*src="\/api\/ads\/assets\/a\/preview"[^>]*opacity-0/);
  });
  it("no asset yet: placeholder only, no <img> that could break", () => {
    const html = renderToStaticMarkup(createElement(PreviewImage, { src: null, compact: true }));
    expect(html).not.toContain('src="null"');
    expect(html.match(/<img/g)?.length).toBe(1); // the Ozzy sprite only
    expect(html).toContain("/brand/ozzy-creator-focused.png");
  });
});

describe("thumbAssetFor", () => {
  const img = (id: string, ratio: string) => ({ id, ratio, mime: "image/png" });
  const story = { locked: true, bonusKind: "story" };
  it("locked bonus ads only ever get their blurred preview poster (full size answers 403)", () => {
    expect(thumbAssetFor({ visualBrief: story, assets: [img("full", "9:16"), img("p", "preview")] }, false)?.id).toBe("p");
    expect(thumbAssetFor({ visualBrief: story, assets: [img("full", "9:16")] }, false)).toBeNull();
    expect(thumbAssetFor({ visualBrief: story, assets: [img("full", "9:16"), img("p", "preview")] }, true)?.id).toBe("full");
  });
  it("prefers the 4:5 still, then another still, then a motion poster; never a video; null with no file", () => {
    expect(thumbAssetFor({ visualBrief: null, assets: [img("sq", "1:1"), img("f", "4:5")] }, false)?.id).toBe("f");
    expect(thumbAssetFor({ visualBrief: null, assets: [{ id: "v", ratio: "9:16", mime: "video/mp4" }, img("po", "poster")] }, false)?.id).toBe("po");
    expect(thumbAssetFor({ visualBrief: null, assets: [{ id: "v", ratio: "9:16", mime: "video/mp4" }] }, false)).toBeNull();
    expect(thumbAssetFor({ visualBrief: null, assets: [] }, false)).toBeNull();
  });
});

describe("restoreAllowed", () => {
  const now = new Date("2026-12-01T00:00:00Z");
  const trial = { adsPlan: "trial", subscriptionStatus: "none" };
  const plan = { adsPlan: "ad_department", subscriptionStatus: "active" };
  it("ledger-paid workspaces: every run (unchanged)", () => {
    expect(restoreAllowed({ ledgerPaid: true, workspace: trial, runKind: "gift", now })).toBe(true);
  });
  it("a plan granted by hand (admin_adjust only) counts for its paid work, not free gift/nurture runs", () => {
    expect(restoreAllowed({ ledgerPaid: false, workspace: plan, runKind: "standard", now })).toBe(true);
    expect(restoreAllowed({ ledgerPaid: false, workspace: plan, runKind: "weekly", now })).toBe(true);
    expect(restoreAllowed({ ledgerPaid: false, workspace: plan, runKind: "gift", now })).toBe(false);
  });
  it("trial, canceled, suspended workspaces never qualify; an unlimited week does", () => {
    expect(restoreAllowed({ ledgerPaid: false, workspace: trial, runKind: "standard", now })).toBe(false);
    expect(restoreAllowed({ ledgerPaid: false, workspace: { adsPlan: "starter", subscriptionStatus: "canceled" }, runKind: "standard", now })).toBe(false);
    expect(restoreAllowed({ ledgerPaid: false, workspace: { ...plan, suspendedAt: now }, runKind: "standard", now })).toBe(false);
    expect(restoreAllowed({ ledgerPaid: false, workspace: { ...trial, unlimitedUntil: new Date(now.getTime() + 1000) }, runKind: "standard", now })).toBe(true);
    expect(restoreAllowed({ ledgerPaid: false, workspace: null, runKind: "standard", now })).toBe(false);
  });
});
