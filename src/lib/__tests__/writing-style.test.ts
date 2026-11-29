import { describe, expect, it } from "vitest";
import { AD_WRITING_RULES, sentences, styleNotes, styleProblems, withWritingRules, WRITING_RULES } from "../writing-style";

const rules = (t: string) => styleProblems(t).map((p) => p.rule);

describe("WRITING_RULES", () => {
  it("carries all 8 guidelines with their examples", () => {
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) expect(WRITING_RULES).toMatch(new RegExp(`^${n}\\. `, "m"));
    expect(WRITING_RULES).toContain("3rd-grade reading level");
    expect(WRITING_RULES).toContain('"slammed the door"');
    expect(WRITING_RULES).toContain('"Keep going"');
    expect(WRITING_RULES).toContain('"He exited his car"');
    expect(WRITING_RULES).toContain("never override the hard rules");
  });
  it("ad variant allows fragments", () => {
    expect(AD_WRITING_RULES).toContain("fragments");
    expect(AD_WRITING_RULES).not.toBe(WRITING_RULES);
  });
  it("withWritingRules appends once", () => {
    const s = withWritingRules("You write emails.");
    expect(s.startsWith("You write emails.\n\nWRITING STYLE")).toBe(true);
    expect(withWritingRules(s)).toBe(s);
  });
});

describe("styleProblems", () => {
  it("passes clean, plain copy", () => {
    expect(styleProblems("Hi Sam,\n\nYour ads are ready. We made them from your website. Pick one and post it today.")).toEqual([]);
  });
  it("flags each filler word, case-insensitive", () => {
    for (const w of ["very", "super", "really", "actually", "just", "totally", "extremely", "basically", "literally", "simply", "truly", "incredibly", "highly", "definitely"]) {
      expect(styleProblems(`It is ${w.toUpperCase()} good.`).find((p) => p.rule === "filler")?.match.toLowerCase()).toBe(w);
    }
  });
  it("leaves words that merely contain a filler alone", () => {
    expect(styleProblems("A superb plan. Justice for all. The reality is clear. Simplify it. Truthful copy. Superman flies.")).toEqual([]);
  });
  it("flags 'way' only as an intensifier", () => {
    expect(styleProblems("This is way better.").map((p) => p.match)).toEqual(["way better"]);
    expect(styleProblems("Way too long.").map((p) => p.match)).toEqual(["way too"]);
    expect(styleProblems("The way more people find you. No way more work. This way less waste. It is the easiest way to start. Always better. On the way home.")).toEqual([]);
  });
  it("flags sentences over 25 words", () => {
    const long = `${Array.from({ length: 26 }, () => "word").join(" ")}.`;
    expect(rules(long)).toEqual(["long_sentence"]);
    expect(rules(`${Array.from({ length: 25 }, () => "word").join(" ")}.`)).toEqual([]);
    expect(styleProblems(long, { maxWords: 30 })).toEqual([]);
  });
  it("flags 3+ commas in one sentence, not thousands separators", () => {
    expect(rules("We fix roofs, gutters, sidings, and decks.")).toEqual(["commas"]);
    expect(rules("Hi Sam, your ads are ready, so post one.")).toEqual([]);
    expect(rules("It costs $1,000, or $12,000 a year, in total.")).toEqual([]); // 2 real commas
  });
  it("flags common passive patterns", () => {
    expect(styleProblems("The body was carried out of the room.").map((p) => p.match)).toEqual(["was carried"]);
    expect(rules("Your ads were made from your site.")).toEqual(["passive"]);
    expect(rules("The page is quickly updated each week.")).toEqual(["passive"]);
    expect(rules("Ad spend is paid to Meta.")).toEqual(["passive"]);
  });
  it("does not call adjectives or states passive", () => {
    expect(styleProblems("We are interested. She was excited. We are based in Leeds. You are booked. It is red. Speed is key. Your account is connected. Is it needed? They were tired.")).toEqual([]);
    expect(styleProblems("The bed is shed. He has led.")).toEqual([]);
  });
  it("ignores URLs and email addresses", () => {
    expect(styleProblems("Reply to really.simple@example.com or visit https://www.example.com/just/very/actually.")).toEqual([]);
  });
  it("splits on line breaks and sentence ends", () => {
    expect(sentences("Hi there,\nOne. Two! Three? e.g. four")).toEqual(["Hi there,", "One.", "Two!", "Three?", "e.g four"]);
  });
  it("styleNotes dedupes and caps", () => {
    expect(styleNotes("Very very very good.")).toHaveLength(1);
    expect(styleNotes("Very really just simply truly good.", 2)).toHaveLength(2);
  });
});

describe("blog-engine inline copy", () => {
  it("matches WRITING_RULES exactly", async () => {
    // Plain JS module from the separate blog-engine service.
    const blog = await import("../../../blog-engine/src/prompts.js");
    expect(blog.WRITING_RULES).toBe(WRITING_RULES);
    expect(blog.EDITORIAL).toContain(WRITING_RULES);
  });
});
