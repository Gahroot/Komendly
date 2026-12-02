// Real-person proof on the site: the words stay as given, the founder is always labelled, nothing loads before a tap.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ProofCard } from "../proof-card";
import { PROOF, proofEmbedUrl, proofQuoteLine } from "@/lib/ads/proof";

const BANNED = [/unlimited/i, /guarantee/i, /\bROI\b/i, /more (leads|sales|customers)/i, /double your/i, /website2ads/i, /\| Komendly/];
const card = (who: "max" | "nolan") => renderToStaticMarkup(createElement(ProofCard, { who, placement: "test" }));

describe("proof data", () => {
  it("keeps Max's quote and details exactly as given", () => {
    expect(PROOF.max.quote).toBe("We actually closed, within 24 hours, $5000 worth of business.");
    expect(PROOF.max.name).toBe("Max Sherrod");
    expect(PROOF.max.who).toBe("Maxteriorslighting.com, Birmingham, MI");
    expect(proofQuoteLine(PROOF.max)).toBe("“We actually closed, within 24 hours, $5000 worth of business.” Max Sherrod, Maxteriorslighting.com, Birmingham, MI.");
  });
  it("a result claim always travels with the own-result note", () => {
    expect(PROOF.max.note).toBe("Max's own result, with ads made in Komendly. We can't promise the same.");
  });
  it("the founder is labelled as the founder and carries no result quote", () => {
    expect(PROOF.nolan.who).toMatch(/Founder of Komendly/);
    expect(PROOF.nolan.quote).toBeNull();
    expect(proofQuoteLine(PROOF.nolan)).toBeNull();
  });
  it("embed urls: Vimeo player, private key only where the video has one, no tracking cookies", () => {
    const max = proofEmbedUrl(PROOF.max);
    const nolan = proofEmbedUrl(PROOF.nolan);
    expect(max.startsWith("https://player.vimeo.com/video/1252037135?")).toBe(true);
    expect(max).not.toContain("h=");
    expect(nolan.startsWith("https://player.vimeo.com/video/1252037446?h=337f5f110a&")).toBe(true);
    for (const u of [max, nolan]) expect(u).toMatch(/dnt=1/);
  });
  it("the poster images exist in /public", () => {
    for (const p of Object.values(PROOF)) expect(existsSync(join(process.cwd(), "public", p.poster))).toBe(true);
  });
});

describe("ProofCard markup", () => {
  it("Max: quote, name, place and the note are on the card; no player until the tap", () => {
    const out = card("max");
    expect(out).toContain("We actually closed, within 24 hours, $5000 worth of business.");
    expect(out).toContain("Max Sherrod");
    expect(out).toContain("Maxteriorslighting.com, Birmingham, MI");
    expect(out).toContain("We can&#x27;t promise the same.");
    expect(out).toContain("Watch · ");
    expect(out).not.toContain("<iframe");
    expect(out).not.toContain("vimeo.com");
  });
  it("Nolan: says founder of Komendly, and shows no quote", () => {
    const out = card("nolan");
    expect(out).toContain("From the founder");
    expect(out).toContain("Founder of Komendly");
    expect(out).not.toContain("<blockquote");
    expect(out).not.toContain("<iframe");
  });
  it("no banned wording on either card or in the data", () => {
    const all = [card("max"), card("nolan"), JSON.stringify(PROOF)].join(" ");
    for (const re of BANNED) expect(all).not.toMatch(re);
  });
});

describe("placements", () => {
  const read = (f: string) => readFileSync(join(process.cwd(), f), "utf8");
  it("homepage: Max right after the hero (before the offer), the founder after the offer", () => {
    const s = read("src/app/page.tsx");
    const hero = s.indexOf("<StudioHero");
    const max = s.indexOf('who="max"');
    const offer = s.indexOf("<DiyOffer");
    const nolan = s.indexOf('who="nolan"');
    expect(hero).toBeGreaterThan(-1);
    expect(hero).toBeLessThan(max);
    expect(max).toBeLessThan(offer);
    expect(offer).toBeLessThan(nolan);
  });
  it("pricing: Max sits above the plan card; pack page: the quote line sits above the locked ads", () => {
    const pr = read("src/components/billing/ads-pricing.tsx");
    expect(pr.indexOf('who="max"')).toBeGreaterThan(-1);
    expect(pr.indexOf('who="max"')).toBeLessThan(pr.indexOf('aria-labelledby="price-card-h"'));
    const lp = read("src/components/ads/locked-pack-section.tsx");
    expect(lp.indexOf("proofQuoteLine(PROOF.max)")).toBeLessThan(lp.indexOf("<LockedAdCard"));
  });
});
