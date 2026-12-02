import { describe, expect, it } from "vitest";
import { StartRunSchema } from "../run-start";
import { describedFrom, describedPage, describedPayload, describedProblem, nameFromDomain } from "../described-site";
import { extractionNeedsInput } from "../contracts";
import { normalizePageUrl } from "../url-submit";

describe("described-site (the one builder/parser for 'tell Ozzy what you sell')", () => {
  it("builds and reads back the same payload, trimmed", () => {
    const p = describedPayload("  Custom birthday cakes for families in Leeds  ");
    expect(p).toEqual({ described: { text: "Custom birthday cakes for families in Leeds" } });
    expect(describedFrom({ url: "https://x.com", ...p })).toBe("Custom birthday cakes for families in Leeds");
  });
  it("refuses too-short and too-long words, with plain messages, and reads nothing else", () => {
    expect(() => describedPayload("cakes")).toThrow();
    expect(describedProblem("cakes")).toBe("Add a few more words about what you sell.");
    expect(describedProblem("x".repeat(301))).toMatch(/a bit long/);
    expect(describedProblem("Custom birthday cakes")).toBeNull();
    expect(describedFrom({ described: { text: "hi" } })).toBeNull();
    expect(describedFrom(null)).toBeNull();
    expect(describedFrom({ described: "text" })).toBeNull();
  });
  it("makes a page long enough to clear the engine's 'no readable text' floor, even for a short sentence", () => {
    expect(describedPage("https://x.com", "I sell cakes in Leeds").text.length).toBeGreaterThan(50);
  });
  it("names a business from its address when nothing else says", () => {
    expect(nameFromDomain("mybakery.com")).toBe("Mybakery");
    expect(nameFromDomain("www.joes-plumbing.co.uk")).toBe("Joes Plumbing");
  });
  it("the start request accepts the words and refuses a one-word answer", () => {
    expect(StartRunSchema.safeParse({ url: "mybakery.com", described: "Custom birthday cakes" }).success).toBe(true);
    expect(StartRunSchema.safeParse({ url: "mybakery.com", described: "cakes" }).success).toBe(false);
  });
});

describe("blank offer or audience", () => {
  it("is 'needs input' when either is blank, so nothing starts by itself", () => {
    expect(extractionNeedsInput({ mainOffer: "", audience: "Families" })).toBe(true);
    expect(extractionNeedsInput({ mainOffer: "Cakes", audience: "  " })).toBe(true);
    expect(extractionNeedsInput({ mainOffer: "Cakes", audience: "Families" })).toBe(false);
  });
});

describe("page address (PACK-5)", () => {
  it("adds https:// and accepts what an owner types", () => {
    expect(normalizePageUrl("mybakery.com/cakes")).toBe("https://mybakery.com/cakes");
    expect(normalizePageUrl("  http://mybakery.com ")).toBe("http://mybakery.com/");
  });
  it("refuses what isn't an address", () => {
    expect(normalizePageUrl("")).toBeNull();
    expect(normalizePageUrl("my bakery")).toBeNull();
    expect(normalizePageUrl("cakes")).toBeNull();
  });
});
