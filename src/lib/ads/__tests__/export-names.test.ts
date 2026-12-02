import { describe, expect, it } from "vitest";
import { headlineSlug, saveFileName, zipEntryName, zipFolder } from "../export-names";

describe("headlineSlug", () => {
  it("makes a short, plain file name from the headline", () => {
    expect(headlineSlug("Fresh bread by 7am!")).toBe("fresh-bread-by-7am");
    expect(headlineSlug("Joe's Café: 20% off")).toBe("joes-cafe-20-off");
    expect(headlineSlug("!!!")).toBe("");
    expect(headlineSlug("a".repeat(80)).length).toBeLessThanOrEqual(50);
    expect(headlineSlug("word ".repeat(30))).not.toMatch(/-$/);
  });
});

describe("zip names", () => {
  it("puts pictures in folders by size, videos in Videos, and any other size in its own folder", () => {
    expect(zipFolder("4:5", "image/png")).toBe("Feed-4x5");
    expect(zipFolder("9:16", "image/png")).toBe("Stories-9x16");
    expect(zipFolder("1:1", "image/png")).toBe("Square-1x1");
    expect(zipFolder("9:16", "video/mp4")).toBe("Videos");
    expect(zipFolder("3:2", "image/png")).toBe("3x2");
  });
  it("names files after the headline and keeps names unique in a folder", () => {
    const taken = new Set<string>();
    const a = zipEntryName({ headline: "Fresh bread", ratio: "4:5", mime: "image/png", ext: "png", adNumber: 1 }, taken);
    const b = zipEntryName({ headline: "Fresh bread", ratio: "4:5", mime: "image/png", ext: "png", adNumber: 2 }, taken);
    const c = zipEntryName({ headline: "Fresh bread", ratio: "9:16", mime: "image/png", ext: "png", adNumber: 1 }, taken);
    expect([a, b, c]).toEqual(["Feed-4x5/fresh-bread.png", "Feed-4x5/fresh-bread-2.png", "Stories-9x16/fresh-bread.png"]);
  });
  it("falls back to the ad number when the headline has no usable letters", () => {
    expect(zipEntryName({ headline: "???", ratio: "1:1", mime: "image/png", ext: "png", adNumber: 7 }, new Set())).toBe("Square-1x1/ad-07.png");
    expect(saveFileName({ headline: "Fresh bread", ratio: "4:5", ext: "png", adNumber: 1 })).toBe("fresh-bread-4x5.png");
    expect(saveFileName({ headline: "", ratio: "4:5", ext: "jpg", adNumber: 3 })).toBe("ad-03-4x5.jpg");
  });
});
