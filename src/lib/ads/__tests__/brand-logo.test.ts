import { describe, expect, it } from "vitest";
import { effectiveLogoKey, isLogoKeyFor, logoFileProblem, logoKeyFor, logoUrlFor, LOGO_SIZE_MESSAGE, LOGO_TYPE_MESSAGE, sniffLogoType } from "../brand-logo";

const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(16).fill(0)]);

describe("logo upload validation", () => {
  it("recognises PNG, JPG and WebP by their first bytes, and nothing else", () => {
    expect(sniffLogoType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a))).toBe("image/png");
    expect(sniffLogoType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffLogoType(new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]))).toBe("image/webp");
    expect(sniffLogoType(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>"))).toBeNull();
    expect(sniffLogoType(new TextEncoder().encode("GIF89a......"))).toBeNull();
    expect(sniffLogoType(new TextEncoder().encode("MZ executable renamed .png"))).toBeNull();
    expect(sniffLogoType(new Uint8Array())).toBeNull();
  });
  it("checks type and the 5 MB limit in plain words", () => {
    expect(logoFileProblem({ type: "image/png", size: 1000 })).toBeNull();
    expect(logoFileProblem({ type: "image/svg+xml", size: 1000 })).toBe(LOGO_TYPE_MESSAGE);
    expect(logoFileProblem({ type: "application/pdf", size: 1000 })).toBe(LOGO_TYPE_MESSAGE);
    expect(logoFileProblem({ type: "image/jpeg", size: 5 * 1024 * 1024 + 1 })).toBe(LOGO_SIZE_MESSAGE);
    expect(logoFileProblem({ type: "image/webp", size: 0 })).toMatch(/empty/);
  });
  it("only saves a key made for this brand's logo folder", () => {
    const key = logoKeyFor("w1", "b1", "abcd1234", "image/jpeg");
    expect(key).toBe("ws/w1/brand/b1/logo/abcd1234.jpg");
    expect(isLogoKeyFor(key, "w1", "b1")).toBe(true);
    expect(isLogoKeyFor(key, "w2", "b1")).toBe(false);
    expect(isLogoKeyFor(key, "w1", "b2")).toBe(false);
    expect(isLogoKeyFor("ws/w1/brand/b1/logo/../../x.png", "w1", "b1")).toBe(false);
    expect(isLogoKeyFor("ws/w1/brand/b1/logo/a.svg", "w1", "b1")).toBe(false);
  });
});

describe("which logo wins", () => {
  it("the brand's own first; '' means removed and brings nothing back; else the older reading's", () => {
    expect(effectiveLogoKey("ws/up.png", "ws/crawl.png")).toBe("ws/up.png");
    expect(effectiveLogoKey("", "ws/crawl.png")).toBeNull();
    expect(effectiveLogoKey(null, "ws/crawl.png")).toBe("ws/crawl.png");
    expect(effectiveLogoKey(undefined, null)).toBeNull();
  });
  it("changes the address when the logo changes, so the browser doesn't show the old one", () => {
    expect(logoUrlFor("/api/ads/brands/b1/logo", "ws/w/brand/b1/logo/a.png")).not.toBe(logoUrlFor("/api/ads/brands/b1/logo", "ws/w/brand/b1/logo/b.png"));
  });
});
