// The Ad Coach's pure helpers: example questions fill the note (never send), plain words for ad-report terms.
import { describe, expect, it } from "vitest";
import { COACH_LIMITS } from "@/lib/ads/coach/contracts";
import { COACH_EXAMPLE_QUESTIONS, pickQuestion, plainWords } from "../coach/coach-helpers";

describe("example questions", () => {
  it("3 or 4 of them, plain words, each a question that fits the note limit", () => {
    expect(COACH_EXAMPLE_QUESTIONS.length).toBeGreaterThanOrEqual(3);
    expect(COACH_EXAMPLE_QUESTIONS.length).toBeLessThanOrEqual(4);
    for (const q of COACH_EXAMPLE_QUESTIONS) {
      expect(q.endsWith("?")).toBe(true);
      expect(q.length).toBeLessThanOrEqual(COACH_LIMITS.noteMax);
      expect(q).not.toMatch(/awareness|funnel|\bCTR\b|\bROAS\b|impressions/i);
    }
    expect(new Set(COACH_EXAMPLE_QUESTIONS).size).toBe(COACH_EXAMPLE_QUESTIONS.length);
  });
  it("tapping fills the note, replacing what was there; tapping the same one again clears it", () => {
    const q = COACH_EXAMPLE_QUESTIONS[0];
    expect(pickQuestion("", q)).toBe(q);
    expect(pickQuestion("my own words", q)).toBe(q);
    expect(pickQuestion(q, q)).toBe("");
    expect(pickQuestion(`  ${q} `, q)).toBe("");
  });
  it("never goes past the note limit", () => {
    expect(pickQuestion("", "x".repeat(500)).length).toBe(COACH_LIMITS.noteMax);
  });
});

describe("plainWords", () => {
  it("says click rate, not CTR", () => expect(plainWords("2.1% CTR")).toBe("2.1% click rate"));
  it("says how many times each person saw it", () => {
    expect(plainWords("4.6x frequency")).toBe("seen 4.6 times by each person");
    expect(plainWords("Frequency is high")).toBe("times seen is high");
  });
  it("explains cost words and return on ad spend", () => {
    expect(plainWords("CPC $1.20, CPM $9")).toBe("cost per click $1.20, cost per 1,000 views $9");
    expect(plainWords("3.2 ROAS")).toBe("3.2 money back per $1 spent");
  });
  it("leaves everything else alone", () => expect(plainWords("$11.40 per booking")).toBe("$11.40 per booking"));
});
