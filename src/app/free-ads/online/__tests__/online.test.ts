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
