import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PROOF } from "@/lib/ads/proof";

// Landing page for the always-on Meta campaign aimed at people who sell online.
describe("/free-ads/online", () => {
  const src = readFileSync(join(__dirname, "..", "page.tsx"), "utf8");
  it("speaks to online sellers, not local businesses", () => {
    expect(src).toContain('badge: "For online stores"');
    expect(src).not.toMatch(/coaching|course creators/i);
    expect(src).not.toMatch(/local business|quote request|your town/i);
  });
  it("keeps the honesty rules", () => {
    expect(src).not.toMatch(/unlimited|in minutes|guaranteed (leads|sales)|one[- ]click/i);
    expect(src).not.toContain("| Komendly");
  });
  it("shows Max with his own-result note above the offer", () => {
    expect(src.indexOf('<ProofCard who="max"')).toBeGreaterThan(-1);
    expect(src.indexOf('<ProofCard who="max"')).toBeLessThan(src.indexOf('aria-labelledby="stack-title"'));
    expect(PROOF.max.note).toContain("We can't promise the same");
  });
});

describe("/free-ads/online: Ozzy runs your ads (21 Dec 2026)", () => {
  const src = readFileSync(join(__dirname, "..", "page.tsx"), "utf8");
  it("leads with the one offer and explains it in the three shared steps", () => {
    expect(src).toContain("headline: OZZY_COPY.store.headline");
    expect(src).toContain("OZZY_COPY.store.steps.map");
    expect(src).toContain("OZZY_SPEND_LINE");
  });
  it("shows the plans after the free pack, free ads first, with no fixed prices in the page", () => {
    expect(src).toContain("<OzzyOffer");
    expect(src).toContain('firstMonth={{ state: "after_free_ads" }}');
    expect(src).toContain("freeFirst");
    expect(src.indexOf("<OzzyOffer")).toBeGreaterThan(src.indexOf('aria-labelledby="stack-title"'));
    expect(src).not.toMatch(/\$(97|197|297|497)\b/);
    expect(src).not.toMatch(/captain/i);
  });
});
