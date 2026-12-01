import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(join(__dirname, "..", file), "utf8");

// Safari doesn't paint the ad cards (transform + backdrop-blur layers) in CSS multi-column columns 2+.
describe("ad grids", () => {
  it.each(["ad-gallery.tsx", "locked-bonus-section.tsx"])("%s uses grid, not CSS columns", (file) => {
    expect(read(file)).not.toMatch(/\b(sm:|lg:)?columns-\d/);
  });
  // Phones show the ads two to a row (a shorter page, cards still readable); the bonus section keeps its one-per-row phone layout.
  it("the pack gallery is two-up on phones and three wide on large screens", () => {
    const src = read("ad-gallery.tsx");
    expect(src).toMatch(/grid grid-cols-2 items-start gap-x-3 gap-y-5 sm:gap-x-5 sm:gap-y-6 lg:grid-cols-3/);
    expect(src).not.toMatch(/grid items-start gap-x-5 gap-y-6 sm:grid-cols-2/);
  });
  it("the bonus section keeps its own grid", () => {
    expect(read("locked-bonus-section.tsx")).toMatch(/grid items-start gap-x-5 gap-y-6 sm:grid-cols-2 lg:grid-cols-3/);
  });
});
