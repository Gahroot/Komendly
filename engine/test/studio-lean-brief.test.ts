import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { studioBrief } from "../src/studio/brief";
import { leanExemplar, leanPromoBrief, leanStudioMd, leanTurnPrompt } from "../src/studio/lean-brief";

describe("lean brief (STUDIO_BRIEF=lean)", () => {
  const full = studioBrief({ brand: { name: "Maxteriors", url: "https://maxteriorslighting.com", colors: [{ hex: "#f5c518" }], fonts: [], logoFile: "logo.png" }, uploads: [], paid: true, userText: "Make a 15-second promo" });
  it("drops the style standards, keeps mechanics, files and brand, adds the bar and the bug list", () => {
    const lean = leanStudioMd(full);
    expect(lean.length).toBeLessThan(full.length * 0.5);
    for (const h of ["## Motion design standard", "## Design standard", "## Craft rules", "## Make it move", "## Atmosphere"]) expect(lean).not.toContain(h);
    for (const h of ["## Their brand", "## Rules for this studio", "## The bar: real edits", "## Bugs", "Ensure all scene changes are clean."]) expect(lean).toContain(h);
    expect(lean).toContain("Maxteriors");
    expect(lean.indexOf("## The bar")).toBeGreaterThan(lean.indexOf("## Rules for this studio"));
  });
  it("the promo section and turn prompt are short; the reference sheets ship in the kit", () => {
    expect(leanPromoBrief().split(/\s+/).length).toBeLessThan(160);
    const t = leanTurnPrompt({ userText: "Make a promo", firstTurn: true, attached: [] });
    expect(t).toMatch(/kit\/references/);
    expect(t).not.toMatch(/Motion:|Design:/);
    for (const f of ["README.md", "still-object-snowmobile.jpg", "explainer-2d-1.jpg"]) expect(existsSync(new URL(`../src/studio/kit/references/${f}`, import.meta.url))).toBe(true);
    expect(leanExemplar({ testimonial: false, promo: true })).toMatch(/still-object/);
    expect(leanExemplar({ testimonial: true, promo: false })).toBeNull();
  });
});
