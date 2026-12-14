import { describe, expect, it } from "vitest";
import { findColours, offPalette, onPalette, paletteNote, replaceOffPalette, videoPalette } from "../src/studio/palette";
import { withPaletteNote } from "../src/studio/creative";

const PERR = ["#05796c", "#01796f", "#191918", "#2f2b26", "#9a8f84"];
const PROTEAM = ["#0a1931", "#2db7ff", "#ffffff", "#000000", "#444444", "#ebe7e7"];

describe("brand palette check", () => {
  it("perrdaht: the invented violet and navy are flagged; brand teal, its tints and greys are fine", () => {
    const concept = `Mid-ground: hairline #7A3FF1 rules. Graded cool navy (#002D62) in shadow. scrim rgba(0,45,98,.72). Ink #000000, paper #FFFFFF, grey #323232. Teal #05796c button, darker teal #035a50, mint tint #cfe9e5, stone #9a8f84, warm white #fffde9.`;
    const off = offPalette(concept, PERR).map((o) => o.hex);
    expect(off).toContain("#7a3ff1");
    expect(off).toContain("#002d62");
    for (const ok of ["#05796c", "#035a50", "#cfe9e5", "#9a8f84", "#000000", "#ffffff", "#323232", "#fffde9"]) expect(off).not.toContain(ok);
    expect(onPalette("#01796f", PERR)).toBe(true);
  });
  it("greys and near-blacks are always neutral", () => {
    for (const g of ["#111111", "#444", "#9a9a9a", "#ebe7e7", "#f5f5f0"]) expect(onPalette(g, PERR)).toBe(true);
  });
  it("Pro Team: shades of their blue pass, a foreign violet doesn't", () => {
    const css = ".a{color:#0868ad;background:#142f50;border-color:#a4ddfb} .b{fill:%232db7ff} .c{color:#a970fe}";
    expect(offPalette(css, PROTEAM).map((o) => o.hex)).toEqual(["#a970fe"]);
  });
  it("reads hex with alpha and rgb()/rgba(); faint colours are ignored", () => {
    expect(findColours("#7a3ff180 rgb(122 63 241) rgba(1,2,3,0.5)").map((c) => c.hex)).toEqual(["#7a3ff1", "#7a3ff1", "#010203"]);
    expect(offPalette("box-shadow: 0 0 9px #7a3ff120", PERR)).toEqual([]);
  });
  it("corrects a concept deterministically to the nearest brand colour", () => {
    const fixed = replaceOffPalette("accent #7A3FF1, glow rgba(122,63,241,.5), teal #05796c", PERR);
    expect(offPalette(fixed, PERR)).toEqual([]);
    expect(fixed).toContain("#05796c");
  });
  it("no palette or user-named colours: no check; user hex colours are allowed", () => {
    expect(videoPalette([], "promo")).toEqual([]);
    expect(videoPalette(PERR, "make the background purple please")).toEqual([]);
    expect(videoPalette(PERR, "a green control room promo for perrdaht.com")).toEqual(PERR);
    expect(offPalette("#7a3ff1", videoPalette(PERR, "use #7A3FF1 for the button"))).toEqual([]);
  });
  it("adds a correction note to the review, never a block", () => {
    const note = paletteNote(offPalette("#7a3ff1", PERR), PERR, "The video");
    expect(note).toMatch(/#7a3ff1/);
    expect(withPaletteNote({ broken: [] as string[], score: 8 }, note)?.broken).toHaveLength(1);
    expect(withPaletteNote(null, note)).toBeNull();
    expect(paletteNote([], PERR, "x")).toBeNull();
  });
});

it('keeps requested subject colours out of automatic brand correction, even without the word colour', () => {
  const gold = ['#c8a34a'];
  const request = 'Create a seven-second 16:9 animation for a fictional instant camera called Mint. A little camera pops open, takes a photo and slides a mint green landscape print out onto a cream background. End with Mint and “Keep the moment.” Make it now with original motion graphics.';
  for (const text of [request, 'a mint green landscape print', 'a sky-blue paper plane', 'a coral bottle', 'on a cream background']) {
    const palette = videoPalette(gold, text);
    expect(palette, text).toEqual([]);
    expect(replaceOffPalette('art: #71e8b8', palette)).toBe('art: #71e8b8');
  }
  for (const text of ['An advert for Mint', 'a green control room promo', 'A brief for Blue Sky Media', 'Use Black Friday as the headline', 'use white text on a black background']) {
    expect(videoPalette(gold, text), text).toEqual(gold);
  }
});
