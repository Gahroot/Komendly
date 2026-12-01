// Which tile a logo sits on: light unless it is a light mark on a transparent background.
import { describe, expect, it } from "vitest";
import { needsDarkTile } from "../logo-tone";

/** rows of "k" (black), "w" (white), "." (transparent), "r" (red) -> RGBA */
function px(rows: string[]): Uint8ClampedArray {
  const out: number[] = [];
  for (const ch of rows.join("")) {
    out.push(...(ch === "k" ? [0, 0, 0, 255] : ch === "w" ? [255, 255, 255, 255] : ch === "r" ? [200, 30, 40, 255] : [0, 0, 0, 0]));
  }
  return Uint8ClampedArray.from(out);
}

describe("needsDarkTile", () => {
  it("a black wordmark on transparent stays on the light tile (the dark tile hid it)", () => {
    expect(needsDarkTile(px(["........", ".kkkkkk.", ".k....k.", "........"]))).toBe(false);
  });
  it("a white mark on transparent gets the dark tile", () => {
    expect(needsDarkTile(px(["........", ".wwwwww.", ".w....w.", "........"]))).toBe(true);
  });
  it("a coloured mark is fine on the light tile", () => {
    expect(needsDarkTile(px(["....", ".rr.", ".rr.", "...."]))).toBe(false);
  });
  it("a logo with its own white background, or a self-contained tile, is fine on the light tile", () => {
    expect(needsDarkTile(px(["wwww", "wkkw", "wwww", "wwww"]))).toBe(false);
    expect(needsDarkTile(px(["kkkk", "kwwk", "kkkk", "kkkk"]))).toBe(false);
  });
  it("an empty or unreadable picture is not guessed at", () => {
    expect(needsDarkTile(px(["....", "....", "....", "...."]))).toBe(false);
    expect(needsDarkTile(new Uint8ClampedArray(0))).toBe(false);
  });
});
