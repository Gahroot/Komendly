import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { reworkPrompt, needsRework } from "../src/studio/creative";
import { KIT_DIR } from "../src/studio/kit-install";
import { isTestimonialTurn, missingDeliverables, requestedRatios, requestedVariants, testimonialBrief } from "../src/studio/testimonial";

type W = { text: string; start: number; end: number; filler?: boolean };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lib: any = await import(join(KIT_DIR, "bin", "testimonial-lib.mjs"));
// The owner's real request (prompt-2.md).
const PROMPT2 = "Let's turn devstorage/capcut-renders/max testimonial komendly.mp4 into an ad. For about 25 seconds:  \n0–3s, hook text over his face: the result, his type and the timeframe. For example: \"Roofer closed $5,000in24hoursfromafreeadpack.\"Cuthisclipsoitstartsmid-story,righton\"Weactuallyclosedwithin24hours…\".Don'tuseanywarm-up.3–15s,thetestimonial,cuttight.Burninbigcaptions.Animate\"24hours\"and\"$5,000\" so they pop when he says them. Remove pauses and filler words.  \n15–22s, the bridge, which is where the motion agent helps. Show what he did in one line, with real product visuals: \"He put in his website. Got 10 ads in minutes. Free.\" This replaces the company name he forgot.  \n22–28s, CTA: \"Get your free ad pack at komendly.com/free-ads,\" with the Ozzy end card.  \nWhat to test  \nA: the raw clip with captions, a lower-third and an end card. It's cheap, and real people often outperform polished edits.  \nB: the framed version above.\n\nuse local project /komendly ozzy branding. Make sure every scene change is clean, add nice, fun music that's. Exciting and commercial free. I don't care what music.\n\nMax Sherrod MaxteriorsLighting.com Birmingham, MI\n\ni want it in both 9:16 and 16:9 for meta ads";

// "So we used it, um, last month. We actually closed within 24 hours, $5,000 worth of business."
const say = (s: string, t0 = 0, gap = 0.05): W[] => { let t = t0; return s.split(" ").map((text) => { const w = { text, start: +t.toFixed(2), end: +(t + 0.3).toFixed(2) }; t += 0.3 + gap; return w; }); };
const WORDS: W[] = [...say("So we used it,"), { text: "um,", start: 1.5, end: 1.8, filler: true }, ...say("last month.", 2.0), ...say("We actually closed within 24 hours, $5,000 worth of business.", 4.0)];

describe("testimonial-lib: cut plans", () => {
  it("A keeps the clip's order and drops fillers and pauses", () => {
    const { spans } = lib.planCut(WORDS, { variant: "a" });
    expect(spans[0][0]).toBe(0);
    expect(spans.every(([s, e]: [number, number]) => !(s < 1.6 && e > 1.7))).toBe(true);
    for (let i = 1; i < spans.length; i++) expect(spans[i][0]).toBeGreaterThan(spans[i - 1][1]);
  });
  it("B opens on the start line (spacing and punctuation ignored), then the earlier part", () => {
    const p = lib.planCut(WORDS, { variant: "b", start: "Weactuallyclosedwithin24hours…" });
    expect(WORDS[p.startWord]?.text).toBe("We");
    expect(p.spans[0][0]).toBeGreaterThan(3.8);
    expect(p.spans.at(-1)[1]).toBeLessThan(4);
    expect(p.warnings).toEqual([]);
  });
  it("B without a start line opens on the strongest result; an unknown start line warns", () => {
    expect(WORDS[lib.planCut(WORDS, { variant: "b" }).startWord]?.text).toBe("We");
    expect(lib.planCut(WORDS, { variant: "b", start: "nothing like this was said" }).warnings[0]).toMatch(/not found/);
  });
  it("cut times are the running span lengths", () => {
    expect(lib.cutTimes([[6, 10], [0, 4.5]])).toEqual([4]);
  });
});

describe("testimonial-lib: words", () => {
  it("pops phrases on the words they are said, with the starter's nth", () => {
    const { pops, missing } = lib.resolvePops([...WORDS, ...say("In 24 hours.", 20)], ["24 hours", "$5,000", "a million"]);
    expect(pops).toEqual([{ word: "24", nth: 1, label: "hours" }, { word: "24", nth: 2, label: "hours" }, { word: "$5,000", nth: 1, label: "worth of business" }]);
    expect(missing).toEqual(["a million"]);
  });
  it("hook, bridge and CTA from plain sentences", () => {
    expect(lib.hookFrom("Lighting installer closed $5,000 in 24 hours.")).toEqual({ kicker: "Lighting installer", lines: ["closed [$5,000]", "_in [24 hours.]_"] });
    const b = lib.bridgeFrom({ lines: "He put in his website. Got 10 ads in minutes. Free.", site: "x.com" });
    expect(b.type.text).toBe("x.com");
    expect(b.cards.headline).toEqual(["Got {10} ads", "_in minutes._"]);
    expect(b.offer.big).toBe("Free.");
    expect(lib.ctaFrom("Get your free ad pack at komendly.com/free-ads,")).toEqual({ headline: ["Get your", "_[free]_ ad pack"], button: "komendly.com/free-ads" });
  });
  it("fills the real starter's marked places", () => {
    const html = lib.fillStarter(readFileSync(join(KIT_DIR, "starters", "testimonial-clip.html"), "utf8"), { width: 1920, height: 1080, duration: 20, clipSeconds: 9, music: null, vars: lib.paletteVars({ bg: "#ffffff", accent: "#1f7a5c" }), fontCss: "", data: { mode: "raw", words: [] } });
    expect(html).toContain('data-width="1920" data-height="1080" data-duration="20"');
    expect(html).toContain('"mode": "raw"');
    expect(html).not.toContain('<audio id="music" src=');
    expect(html).toContain("--sky-1: #"); // the :root block survives (the header comment also names <audio id="music">)
    expect(html).toContain("--accent: #1f7a5c;");
  });
});

describe("testimonial turn detection", () => {
  const clip = { kind: "video", durationSec: 11.3, hasAudio: true };
  it("a testimonial/ad request with a talking clip", () => {
    expect(isTestimonialTurn(PROMPT2, [clip])).toBe(true);
    expect(isTestimonialTurn("Turn my clip into an ad for Meta", [clip])).toBe(true);
  });
  it("not without a clip with sound, nor for a reference ad or a plain video", () => {
    expect(isTestimonialTurn(PROMPT2, [{ ...clip, hasAudio: false }])).toBe(false);
    expect(isTestimonialTurn(PROMPT2, [{ ...clip, reference: true }])).toBe(false);
    expect(isTestimonialTurn(PROMPT2, [{ kind: "image", durationSec: null }])).toBe(false);
    expect(isTestimonialTurn("Make a launch video for our new feature", [clip])).toBe(false);
  });
  it("reads variants and ratios; finds what is not declared", () => {
    expect(requestedVariants(PROMPT2)).toEqual(["a", "b"]);
    expect(requestedRatios(PROMPT2)).toEqual(["9:16", "16:9"]);
    expect(requestedVariants("make an ad from this clip")).toEqual(["b"]);
    expect(requestedRatios("make an ad from this clip")).toEqual(["9:16"]);
    const declared = [{ label: "B — Hook · 9:16", composition: "ad-b/9x16", ratio: "9:16" }, { label: "B — Hook · 16:9", composition: "ad-b/16x9", ratio: "16:9" }];
    expect(missingDeliverables(["a", "b"], ["9:16", "16:9"], declared)).toEqual(["A 9:16", "A 16:9"]);
    expect(missingDeliverables(["a", "b"], ["9:16", "16:9"], [...declared, { composition: "ad-a/9x16" }, { label: "A: raw clip · 16:9", composition: "ad-a/16x9", ratio: "16:9" }])).toEqual([]);
    expect(testimonialBrief({ variants: ["a", "b"], ratios: ["9:16"] })).toContain("A 9:16, B 9:16");
  });
  it("an unfinished request always reworks and the prompt names it first", () => {
    const t = { score: 9, templated: false, broken: [], notes: [], requestDone: false, missed: "Build the missing video(s): A 9:16" };
    expect(needsRework(t)).toBe(true);
    const p = reworkPrompt(t, undefined, { concept: false });
    expect(p.split("\n")[1]).toBe("- NOT DONE YET: Build the missing video(s): A 9:16");
    expect(p).not.toContain("concept.md");
  });
});

// The words of the real clip, shape-wise: warm-up, the result, then the rest of the story ("They pumped out 300 ads...").
const STORY: W[] = [
  ...say("So my company is Maxteriors Lighting.", 0), { text: "Um,", start: 2.3, end: 2.6, filler: true }, ...say("and I got a free ad pack.", 2.8),
  ...say("We actually closed within 24 hours, $5,000 worth of business.", 6.8), ...say("They pumped out 300 ads, and the turnaround was less than 24 hours.", 10.6),
];
const DUR = 15.5;

describe("testimonial-lib: coverage guard", () => {
  it("a keep that drops most of the story falls back to the default hook-first cut, with a warning", () => {
    const p = lib.planCut(STORY, { variant: "b", start: "We actually closed within 24 hours", keep: { a: "0-15.5", b: "6.80-10.5" }, duration: DUR });
    expect(p.coverage).toBeGreaterThanOrEqual(lib.MIN_COVERAGE);
    expect(p.warnings.join(" ")).toMatch(/kept only \d+% .*default cut/);
    expect(p.spans[0][0]).toBeGreaterThan(6.5); // still opens on the result line
    const cut = lib.coverage(STORY, p.spans);
    expect(cut).toBeGreaterThan(0.75);
  });
  it("a keep with enough coverage, or allowShort, is used as given; keep can be per variant", () => {
    expect(lib.planCut(STORY, { variant: "a", keep: { a: "0-15.5", b: "6.8-10.5" }, duration: DUR }).spans).toEqual([[0, 15.5]]);
    const short = lib.planCut(STORY, { variant: "b", keep: "6.8-10.5", allowShort: true, duration: DUR });
    expect(short.spans).toEqual([[6.8, 10.5]]);
    expect(short.warnings).toEqual([]);
    expect(lib.keepFor({ b: "1-2" }, "a")).toBeNull();
  });
  it("pops land only on kept words: '24 hours' pops in the default cut, a dropped word is reported", () => {
    const p = lib.planCut(STORY, { variant: "b", start: "We actually closed within 24 hours", keep: { b: "6.80-10.5" }, duration: DUR });
    const kept = STORY.filter((w) => p.spans.some(([a, b]: [number, number]) => (w.start + w.end) / 2 >= a && (w.start + w.end) / 2 <= b));
    const { pops, missing } = lib.resolvePops(kept, [{ phrase: "24 hours", label: "hours" }, { word: "$5,000", count: false }, { word: "300", nth: 2 }]);
    expect(pops.filter((x: { word: string }) => x.word === "24")).toHaveLength(2);
    expect(pops.find((x: { word: string }) => x.word === "$5,000")).toEqual({ word: "$5,000", count: false, label: "worth of business" });
    expect(missing).toEqual(["300"]);
  });
});

describe("testimonial-lib: captions and pacing", () => {
  it("captions use the heavy caption sans, not the brand's body font", () => {
    const starter = readFileSync(join(KIT_DIR, "starters", "testimonial-clip.html"), "utf8");
    expect(starter).toMatch(/--caption: "Host Grotesk"/);
    expect(starter).toMatch(/\.cap \{[^}]*font-family: var\(--caption\)[^}]*font-weight: 8\d0/);
    const html = lib.fillStarter(starter, { width: 1080, height: 1920, duration: 20, clipSeconds: 9, music: null, vars: { "--text": '"Geist Mono", system-ui, sans-serif' }, fontCss: "", data: { words: [] } });
    expect(html).toContain('--text: "Geist Mono", system-ui, sans-serif;');
    expect(html).toContain('--caption: "Host Grotesk", system-ui, sans-serif;');
  });
  it("bridge holds and the end card are clamped so the footage stays the biggest part", () => {
    const bridge = lib.bridgeFrom({ type: { headline: "He put in his website.", hold: 0.63 }, cards: { headline: "Got 10 ads in minutes.", hold: 6.35 }, offer: { big: "Free.", hold: 0.05 } }, { images: [{ src: "a.jpg" }] });
    const p = lib.clampPacing(bridge, 9);
    expect([p.bridge.type.hold, p.bridge.cards.hold, p.bridge.offer.hold, p.endHold]).toEqual([0.5, 0.5, 0.05, 6]);
    expect(p.warnings).toHaveLength(3);
    const bridgeSec = lib.bridgeSeconds(p.bridge, true);
    expect(bridgeSec).toBeLessThan(9); // type ~3.1 + cards ~3.45 + offer ~2.2
    expect(lib.clampPacing(null, 1).endHold).toBe(4);
  });
  it("the name plate waits for the hook to leave", () => {
    expect(lib.personAfterHook({ name: "Max", from: 0.24 }, { until: 2.72 }).person.from).toBe(2.97);
    expect(lib.personAfterHook({ name: "Max", from: 0.24 }, null).person.from).toBe(0.24);
    expect(lib.personAfterHook({ name: "Max", from: 3.5 }, { until: 2.72 }).warning).toBeNull();
  });
});

import { wantsShortCut } from "../src/studio/testimonial";
import { readFileSync as readFileSync2 } from "node:fs";
describe("short cuts only when asked", () => {
  it("prompt-2 (start mid-story) does not ask for a short cut; explicit short asks do", () => {
    expect(wantsShortCut(PROMPT2)).toBe(false);
    expect(wantsShortCut("make a 10-second version")).toBe(true);
    expect(wantsShortCut("Keep it short please")).toBe(true);
    expect(wantsShortCut("a 30 second testimonial ad")).toBe(false);
  });
  it("the tool ignores a spec allowShort and the warning explains what 'start on' means", () => {
    const tool = readFileSync2(new URL("../src/studio/kit/bin/testimonial.mjs", import.meta.url), "utf8");
    expect(tool).toContain('process.env.STUDIO_ALLOW_SHORT === "1"');
    expect(tool).not.toContain("spec.allowShort");
  });
});

describe("cut.mjs keeps the story on testimonial turns", () => {
  it("refuses a hand cut that keeps under 75% of the words, allows it outside testimonial turns", async () => {
    const { execFileSync } = await import("node:child_process");
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(join(tmpdir(), "cut-"));
    const words = Array.from({ length: 20 }, (_, i) => ({ text: `w${i}`, start: i * 0.5, end: i * 0.5 + 0.4 }));
    writeFileSync(join(dir, "w.json"), JSON.stringify({ words }));
    writeFileSync(join(dir, "clip.mp4"), "");
    const run = (env: Record<string, string>) => {
      try {
        return execFileSync(process.execPath, [join(KIT_DIR, "bin", "cut.mjs"), join(dir, "clip.mp4"), "--keep", "6-10", "--words", join(dir, "w.json")], { env: { ...process.env, ...env }, encoding: "utf8" });
      } catch (e) {
        return String((e as { stdout?: string }).stdout ?? "");
      }
    };
    expect(run({ STUDIO_TESTIMONIAL_TURN: "1" })).toMatch(/keeps only \d+% of what they said/);
    expect(run({})).not.toMatch(/keeps only/);
  });
});
