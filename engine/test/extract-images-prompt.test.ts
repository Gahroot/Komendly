import { describe, expect, it } from "vitest";
import { IMAGES_SYSTEM } from "../src/jobs/extract/llm";

describe("image classification prompt", () => {
  it("only real photographed faces count as hasFace; cartoons, mascots and book covers do not", () => {
    expect(IMAGES_SYSTEM).toMatch(/hasFace: true ONLY when a real human face is visible in a photograph/);
    expect(IMAGES_SYSTEM).toMatch(/Cartoon, mascot, drawn or stylised characters/);
    expect(IMAGES_SYSTEM).toMatch(/book or album covers made of artwork are hasFace=false/);
  });
  it("a book cover is a product, not an illustration", () => {
    expect(IMAGES_SYSTEM).toMatch(/product = .*book or album cover/);
  });
});
