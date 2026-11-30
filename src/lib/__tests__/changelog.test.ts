import { describe, expect, it } from "vitest";
import { CHANGELOG } from "@/lib/changelog";

const BANNED = [/unlimited/i, /guaranteed? (leads|sales|results|roi)/i, /one[- ]click/i, /\broi\b/i, /email verification/i, /verify your email/i, /publish(es)? .*to meta/i];

describe("CHANGELOG", () => {
  it("has entries with real ISO dates, newest first, one entry per date", () => {
    expect(CHANGELOG.length).toBeGreaterThan(0);
    for (const e of CHANGELOG) {
      expect(e.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(new Date(`${e.date}T00:00:00Z`).toISOString().slice(0, 10)).toBe(e.date);
    }
    const dates = CHANGELOG.map((e) => e.date);
    expect([...dates].sort().reverse()).toEqual(dates);
    expect(new Set(dates).size).toBe(dates.length);
  });

  it("every entry has short, non-empty bullets with balanced backticks", () => {
    for (const e of CHANGELOG) {
      expect(e.items.length).toBeGreaterThan(0);
      for (const item of e.items) {
        expect(item.trim().length).toBeGreaterThan(10);
        expect(item.length).toBeLessThan(400);
        expect((item.match(/`/g) ?? []).length % 2).toBe(0);
      }
    }
  });

  it("never uses banned claims", () => {
    for (const e of CHANGELOG) {
      for (const text of [e.title ?? "", ...e.items]) {
        for (const re of BANNED) expect(text, `${e.date}: ${text}`).not.toMatch(re);
      }
    }
  });
});
