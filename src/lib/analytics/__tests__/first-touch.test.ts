import { describe, expect, it } from "vitest";
import { withLastTouchUtm } from "@/lib/analytics/first-touch";

const organic = { referrer: "google.com", landing: "/ad-examples/roofers", at: "2026-11-01T00:00:00.000Z" };
const cta = { utm_source: "blog", utm_medium: "article", utm_campaign: "my-post", utm_content: "end", landing: "/free-ads", at: "2026-11-02T00:00:00.000Z" };

describe("withLastTouchUtm", () => {
  it("fills a UTM-less first touch with the last touch's UTM, keeping referrer and landing", () => {
    expect(withLastTouchUtm(organic, cta)).toEqual({ ...organic, utm_source: "blog", utm_medium: "article", utm_campaign: "my-post", utm_content: "end" });
  });
  it("never overwrites a first touch that has UTM", () => {
    const first = { utm_source: "facebook", utm_campaign: "c1", landing: "/free-ads" };
    expect(withLastTouchUtm(first, cta)).toBe(first);
  });
  it("keeps the first touch when the last touch has no UTM, and falls back to the last touch", () => {
    expect(withLastTouchUtm(organic, { referrer: "bing.com" })).toBe(organic);
    expect(withLastTouchUtm(organic, null)).toBe(organic);
    expect(withLastTouchUtm(null, cta)).toBe(cta);
    expect(withLastTouchUtm(null, null)).toBeNull();
  });
});
