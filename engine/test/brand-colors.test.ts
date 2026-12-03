import { describe, expect, it } from "vitest";
import { settleBrandColors } from "../src/jobs/extract/brand-colors";

describe("settleBrandColors", () => {
  it("maxteriors: the yellow of the logo and buttons stays, the page's taupe and greys go", () => {
    const raw = [
      { hex: "#fbb505", role: "accent", source: "logo" }, { hex: "#efb708", role: "primary" }, { hex: "#514f46", role: "bg" },
      { hex: "#2e2c25", role: "secondary" }, { hex: "#eec23a", role: "accent" }, { hex: "#ffffff", role: "text" },
      { hex: "#999999", role: "secondary" }, { hex: "#f5f5f5", role: "bg" }, { hex: "#cccccc", role: "secondary" },
    ];
    const out = settleBrandColors(raw);
    expect(out.map((c) => c.hex)).toEqual(["#fbb505", "#2e2c25", "#ffffff"]);
    expect(out[0]?.source).toBe("logo");
  });
  it("orders brand hues by use (buttons/headings) and keeps two distinct brand colours", () => {
    const measured = new Map([["#1a56db", { weight: 9, where: "cta" }], ["#e11d48", { weight: 3, where: "heading" }], ["#1c4fd0", { weight: 2, where: "link" }]]);
    const out = settleBrandColors([{ hex: "#e11d48", role: "accent" }, { hex: "#1a56db", role: "primary" }, { hex: "#1c4fd0", role: "secondary" }, { hex: "#111111", role: "text" }], measured);
    expect(out.map((c) => c.hex)).toEqual(["#1a56db", "#e11d48", "#111111"]);
  });
  it("a grey-only site keeps its neutrals instead of nothing", () => {
    expect(settleBrandColors([{ hex: "#111111", role: "text" }, { hex: "#ffffff", role: "bg" }]).map((c) => c.hex)).toEqual(["#111111", "#ffffff"]);
  });
});
