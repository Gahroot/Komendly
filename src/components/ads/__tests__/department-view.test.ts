// The three Ozzy Ad Department pages in every state: locked, empty, needs first ads, running, failed, result.
// Same skeleton for all three: title, one plain line, ONE primary button, results as cards with Copy on each item.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AdPlanSchema, BONUS_KINDS, BONUS_META, CHECKUP_AREAS, CheckupSchema, HOOK_LEVELS, HookLibrarySchema, type AdsBonusKind } from "@/lib/ads/bonuses/contracts";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));
vi.mock("@/app/ads/app/department/actions", () => ({ startBonusAction: async () => ({ ok: true }) }));

import { DepartmentView, type DepartmentData, type DepartmentViewProps } from "../ad-department/department-view";
import { DEPARTMENT_COPY, HOOK_LEVEL_EXPLAIN, LOCKED_LINE, NEEDS_FIRST_ADS, departmentState, siteName } from "../ad-department/department-copy";

const esc = (t: string) => t.replace(/'/g, "&#x27;").replace(/&(?!#x27;|amp;)/g, "&amp;");
const BANNED = /unlimited|awareness|funnel|\bCTR\b|\bROI\b|guarantee|\| Komendly|impressions|conversion/i;
const gold = (h: string) => (h.match(/spellbar__cta/g) ?? []).length;
const view = (p: DepartmentViewProps) => renderToStaticMarkup(createElement(DepartmentView, p));

const checkup = CheckupSchema.parse({
  summary: "Your headline is clear, but the phone number is hard to find on a phone.",
  fixes: CHECKUP_AREAS.map((area, i) => ({
    area, title: `Fix number ${i + 1} for ${area}`, whatsWrong: `Something is wrong with the ${area}.`, whyItMatters: `People leave when the ${area} is unclear.`,
    rewrite: i % 2 === 0 ? `New words for ${area}` : null,
  })),
});
const plan = AdPlanSchema.parse({
  summary: "Run one ad a week and judge it on the seventh day.",
  rules: ["Keep one ad running at a time.", "Don't change a running ad."],
  weeks: [1, 2, 3, 4].map((week) => ({ week, adId: `ad${week}`, adHeadline: `Headline ${week}`, why: "It names the worry people have.", dailyBudgetUsd: 10 + week, primaryText: `Post text for week ${week}`, headline: `Short headline ${week}`, judgeWhen: "After seven days of running." })),
});
const library = HookLibrarySchema.parse({
  industry: "dentist",
  offer: "free first check-up",
  hooks: HOOK_LEVELS.flatMap((level, l) => Array.from({ length: l === 0 ? 14 : 13 }, (_, i) => ({ level, text: `Hook ${l}-${i} for sore teeth` }))),
  captions: HOOK_LEVELS.flatMap((level, l) => Array.from({ length: l === 0 ? 8 : 6 }, (_, i) => ({ level, text: `Caption ${l}-${i} about booking a visit` }))),
});
const results: Record<AdsBonusKind, DepartmentData> = {
  website_checkup: { kind: "website_checkup", data: { ...checkup, checkedUrl: "https://www.brightsmile.com/" }, rerunOn: null },
  ad_plan: { kind: "ad_plan", data: plan, runIdByAd: { ad1: "runA" } },
  hook_library: { kind: "hook_library", data: library },
};

describe("fixtures are real data", () => {
  it("the library has 40 hooks and 20 captions, the check-up 7 fixes, the plan 4 weeks (the numbers the promises quote)", () => {
    expect(library.hooks).toHaveLength(40);
    expect(library.captions).toHaveLength(20);
    expect(checkup.fixes).toHaveLength(7);
    expect(plan.weeks).toHaveLength(4);
    expect(DEPARTMENT_COPY.website_checkup.promise).toContain("7 fixes");
    expect(DEPARTMENT_COPY.hook_library.promise).toContain("40 hooks and 20 captions");
  });
});

describe.each(BONUS_KINDS)("%s", (kind) => {
  const copy = DEPARTMENT_COPY[kind];
  it("the same skeleton in every state: Ozzy Ad Department kicker, the tool's title (one h1), one plain line, a way back", () => {
    for (const state of ["locked", "empty", "running", "failed", "needs_first_ads"] as const) {
      const out = view({ kind, state });
      expect(out).toContain("Ozzy Ad Department");
      expect(out).toContain(`>${esc(BONUS_META[kind].title)}</h1>`);
      expect(out).toContain(esc(copy.promise));
      expect((out.match(/<h1/g) ?? []).length).toBe(1);
      expect(out).toContain('href="/ads/app"');
    }
  });
  it("locked: one plain card and ONE button to the plans (same place as before)", () => {
    const out = view({ kind, state: "locked" });
    expect(out).toContain(esc(LOCKED_LINE[kind]));
    expect(out).toContain('href="/ads/pricing"');
    expect(out).toContain(">See the plans<");
    expect(gold(out)).toBe(1);
    expect(out).not.toContain(copy.button);
  });
  it("empty: one line and the ONE primary button with this tool's name", () => {
    const out = view({ kind, state: "empty" });
    expect(out).toContain(esc(copy.empty));
    expect(out).toContain(`>${copy.button}<`);
    expect(gold(out)).toBe(1);
  });
  it("needs first ads: one line and one button to make ads", () => {
    const out = view({ kind, state: "needs_first_ads" });
    expect(out).toContain(esc(NEEDS_FIRST_ADS[kind]));
    expect(out).toContain(">Make my first ads<");
    expect(gold(out)).toBe(1);
  });
  it("running: a real label, a polite live region, a skeleton, no percentage, no button to press", () => {
    const out = view({ kind, state: "running" });
    expect(out).toContain(esc(copy.running));
    expect(out).toContain('role="status"');
    expect(out).toContain('aria-busy="true"');
    expect(out).toContain('data-slot="skeleton"');
    expect(out).not.toMatch(/\d+%/);
    expect(gold(out)).toBe(0);
  });
  it("failed: says so in place and offers one way forward", () => {
    const out = view({ kind, state: "failed" });
    expect(out).toContain('role="alert"');
    expect(out).toContain(esc("Ozzy couldn't finish this one."));
    expect(kind === "website_checkup" ? gold(out) : (out.match(/>Check again</g) ?? []).length).toBe(1);
  });
  it("result: the title and promise, cards, Copy on items, no raw JSON, no gold button", () => {
    const out = view({ kind, state: "result", result: results[kind], madeOn: "December 1, 2026" });
    expect(out).toContain(`>${esc(BONUS_META[kind].title)}</h1>`);
    expect(out).toContain("December 1, 2026");
    expect(out).toContain(">Copy<");
    expect(out).not.toMatch(/\{&quot;|\[object Object\]|undefined/);
    expect(gold(out)).toBe(0);
  });
  it("words: no jargon, no promised results, no 'unlimited', no site name in titles, in any state", () => {
    for (const state of ["locked", "empty", "running", "failed", "needs_first_ads"] as const) expect(view({ kind, state })).not.toMatch(BANNED);
    const out = view({ kind, state: "result", result: results[kind], madeOn: "December 1, 2026", refreshing: true });
    expect(out).not.toMatch(BANNED);
    expect(out).not.toMatch(/guaranteed|will (double|triple)|more (leads|sales)/i);
  });
});

describe("website check-up result", () => {
  const out = view({ kind: "website_checkup", state: "result", result: results.website_checkup, madeOn: "December 1, 2026" });
  it("says which site was looked at and when", () => expect(out).toContain("Ozzy looked at brightsmile.com on December 1, 2026"));
  it("7 numbered cards in readable sections, a Copy on each rewrite, one Run again at the end", () => {
    expect((out.match(/<li class="[^"]*break-inside-avoid/g) ?? []).length).toBe(7);
    expect(out).toContain("What&#x27;s wrong:");
    expect(out).toContain("Why it matters:");
    expect(out).toContain("Use these words instead");
    expect((out.match(/aria-label="Copy the new words for/g) ?? []).length).toBe(4);
    expect((out.match(/>Run again</g) ?? []).length).toBe(1);
    expect(out.indexOf("Run again")).toBeGreaterThan(out.lastIndexOf("Fix number 7"));
  });
  it("this week's re-run is used: the date instead of the button", () => {
    const used = view({ kind: "website_checkup", state: "result", result: { ...results.website_checkup, rerunOn: "December 8, 2026" } as DepartmentData });
    expect(used).toContain("You can ask Ozzy for a fresh check on December 8, 2026.");
    expect(used).not.toContain(">Run again<");
  });
  it("a fresh check running: the old result stays, a banner says so, no Run again", () => {
    const busy = view({ kind: "website_checkup", state: "result", result: results.website_checkup, refreshing: true });
    expect(busy).toContain("Ozzy is checking your site again right now.");
    expect(busy).toContain('role="status"');
    expect(busy).not.toContain(">Run again<");
  });
});

describe("30-day plan result", () => {
  const out = view({ kind: "ad_plan", state: "result", result: results.ad_plan, madeOn: "December 1, 2026" });
  it("four week cards, a budget that reads as a suggestion, Copy on post text and headline", () => {
    expect((out.match(/Week \d<\/p>/g) ?? []).length).toBe(4);
    expect(out).toContain("A starting budget to try: ");
    expect(out).not.toMatch(/Spend: /);
    expect((out.match(/aria-label="Copy the week \d post text"/g) ?? []).length).toBe(4);
    expect((out.match(/aria-label="Copy the week \d headline"/g) ?? []).length).toBe(4);
  });
  it("a link to the ad when it still exists, and no Run again (the plan is refreshed by Ozzy, and says so)", () => {
    expect(out).toContain('href="/ads/runs/runA?ad=ad1"'); // opens that ad inside the pack, not just the pack
    expect((out.match(/>See this ad</g) ?? []).length).toBe(1);
    expect(out).not.toContain("Run again");
    expect(out).toContain(esc(DEPARTMENT_COPY.ad_plan.resultNote));
    expect(out).toContain("not a promise of results");
  });
});

describe("hook and caption library result", () => {
  const out = view({ kind: "hook_library", state: "result", result: results.hook_library, madeOn: "December 1, 2026" });
  it("three groups with plain names and one line each, the first open, counts that are real", () => {
    expect((out.match(/<details/g) ?? []).length).toBe(3);
    expect((out.match(/<details[^>]* open/g) ?? []).length).toBe(1);
    for (const lv of HOOK_LEVELS) expect(out).toContain(esc(HOOK_LEVEL_EXPLAIN[lv]));
    expect(out).toContain("14 hooks · 8 captions");
    expect(out).toContain("They feel the problem");
  });
  it("every hook has a Copy and a Make an ad button, every caption a Copy", () => {
    expect((out.match(/aria-label="Copy the hook: /g) ?? []).length).toBe(40);
    expect((out.match(/>Make an ad</g) ?? []).length).toBe(40);
    expect((out.match(/aria-label="Copy this caption"/g) ?? []).length).toBe(20);
    expect(out).not.toContain("Make an ad from this hook");
  });
  it("every tap target is 44px tall or more (no h-7 / h-8 / h-9 buttons)", () => {
    expect(out).not.toMatch(/class="[^"]*\bh-(7|8|9)\b/);
    expect(out).toContain("min-h-11");
  });
});

describe("departmentState", () => {
  const base = { member: true, hasData: false, working: false, failed: false, hasWhatHeNeeds: true };
  it("picks the one state to draw", () => {
    expect(departmentState({ ...base, member: false })).toBe("locked");
    expect(departmentState({ ...base, member: false, hasData: true })).toBe("locked");
    expect(departmentState({ ...base, hasData: true, working: true })).toBe("result");
    expect(departmentState({ ...base, working: true })).toBe("running");
    expect(departmentState({ ...base, hasWhatHeNeeds: false })).toBe("needs_first_ads");
    expect(departmentState({ ...base, failed: true })).toBe("failed");
    expect(departmentState(base)).toBe("empty");
  });
  it("names the site plainly", () => {
    expect(siteName("https://www.brightsmile.com/contact")).toBe("brightsmile.com");
    expect(siteName("brightsmile.com")).toBe("brightsmile.com");
    expect(siteName(undefined)).toBeNull();
  });
});

describe("page titles", () => {
  it("are the plain tool name; the site name is never added", () => {
    const page = readFileSync(join(process.cwd(), "src/app/ads/app/department/[kind]/page.tsx"), "utf8");
    expect(page).toContain("title: { absolute:");
    expect(page).not.toContain("| Komendly");
  });
});
