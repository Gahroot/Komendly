import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PROOF } from "@/lib/ads/proof";

// The Meta ads name Max, so the page they land on must show him, with his own-result note, above the offer.
describe("black-friday page shows Max's video", () => {
  const src = readFileSync(join(__dirname, "..", "page.tsx"), "utf8");
  it("renders the Max proof card above the offer section", () => {
    const card = src.indexOf('<ProofCard who="max"');
    expect(card).toBeGreaterThan(-1);
    expect(card).toBeLessThan(src.indexOf('aria-labelledby="bf-offer"'));
  });
  it("his card always carries the own-result note", () => {
    expect(PROOF.max.note).toContain("We can't promise the same");
  });
});
