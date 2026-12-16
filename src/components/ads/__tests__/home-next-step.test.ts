// RF-006 / RF-015 / RES-6 / RF-004(c): the home "do this next" card, the Ad Plan's current week and "See this ad" link, the Coach guide link.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { homeNextStep } from "@/lib/customer-intel/next-action";
import { currentPlanWeek, planAdHref } from "@/lib/ads/bonuses/plan-week";
import { AdPlanSchema } from "@/lib/ads/bonuses/contracts";
import type { CoachAccess } from "@/lib/ads/coach/access";
import type { CoachHome } from "@/lib/ads/coach/view";
import { HomeNextStepCard } from "../home-next-step-card";
import { CoachScreen } from "../coach/coach-app";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => undefined, push: () => undefined }) }));
vi.mock("@/app/ads/app/department/actions", () => ({ startBonusAction: async () => ({ ok: true }) }));
import { DepartmentView } from "../ad-department/department-view";

const gold = (h: string) => (h.match(/spellbar__cta/g) ?? []).length;
const root = join(__dirname, "../../../..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const state = { paid: true, runStatus: "completed", readyAds: 5, finishedRunId: "run1" } as const;

describe("home next-step card", () => {
  it("no download yet: 'Choose your ads' to the newest pack's ads; ONE card, ONE gold button", () => {
    const h = renderToStaticMarkup(createElement(HomeNextStepCard, { action: homeNextStep(state)! }));
    expect(h).toContain("Choose your ads");
    expect(h).toContain('href="/ads/runs/run1#pack-ads"');
    expect(gold(h)).toBe(1);
    expect((h.match(/<a /g) ?? []).length).toBe(1);
  });
  it("downloaded: 'Post them: here&#x27;s how' to the open guide", () => {
    const h = renderToStaticMarkup(createElement(HomeNextStepCard, { action: homeNextStep({ ...state, downloaded: true })! }));
    expect(h).toContain("Post them: here&#x27;s how");
    expect(h).toContain('href="/ads/runs/run1#launch-guide"');
    expect(h).not.toMatch(/Time for fresh ads|unlimited|guarantee|one-click|minute/i);
  });
  it("Growth Autopilot (hasTeam): directs owner to /ads/team rather than DIY posting instructions", () => {
    const h = renderToStaticMarkup(createElement(HomeNextStepCard, { action: homeNextStep({ ...state, downloaded: true, hasTeam: true })! }));
    expect(h).toContain("Connect Meta so Ozzy&#x27;s team can launch");
    expect(h).toContain('href="/ads/team"');
    expect(h).not.toContain("launch-guide");
  });
  it("is wired on the home page without the sys_simplicity flag, and the box is prefilled for returning customers only", () => {
    const page = read("src/app/ads/app/page.tsx");
    expect(page).toContain("HomeNextStepCard");
    expect(page).toContain("loadCustomerState");
    expect(page).not.toContain("nextStepFor");
    expect(page).toContain("initialUrl={lastBrand?.domain}");
    expect(page).toMatch(/runCount > 0 && !freePack/);
    expect(read("src/components/studio/studio-url-form.tsx")).toContain('useState(initialUrl ?? "")');
  });
});

describe("Ad Plan: current week and See this ad", () => {
  const made = new Date("2026-12-01T10:00:00Z");
  it("week 1 starts the day the plan was made; nothing marked after week 4 or without a date", () => {
    expect(currentPlanWeek(made, new Date("2026-12-02T10:00:00Z"))).toBe(1);
    expect(currentPlanWeek(made, new Date("2026-12-08T10:00:00Z"))).toBe(2);
    expect(currentPlanWeek(made.toISOString(), new Date("2026-12-23T10:00:00Z"))).toBe(4);
    expect(currentPlanWeek(made, new Date("2026-12-29T10:00:00Z"))).toBeNull();
    expect(currentPlanWeek(null, made)).toBeNull();
  });
  it("links to the ad inside its pack", () => {
    expect(planAdHref("runA", "ad1")).toBe("/ads/runs/runA?ad=ad1");
  });
  const plan = AdPlanSchema.parse({
    summary: "Run one ad a week and judge it on the seventh day.",
    rules: ["Keep one ad running at a time.", "Don't change a running ad."],
    weeks: [1, 2, 3, 4].map((week) => ({ week, adId: `ad${week}`, adHeadline: `Headline ${week}`, why: "It names the worry people have.", dailyBudgetUsd: 10 + week, primaryText: `Post text for week ${week}`, headline: `Short headline ${week}`, judgeWhen: "After seven days of running." })),
  });
  it("the page marks this week and each 'See this ad' opens that ad, not just the pack", () => {
    const h = renderToStaticMarkup(createElement(DepartmentView, { kind: "ad_plan", state: "result", madeOn: "December 1, 2026", result: { kind: "ad_plan", data: plan, runIdByAd: { ad2: "runA" }, currentWeek: 2 } }));
    expect(h).toContain("Week 2 · This week");
    expect((h.match(/This week/g) ?? []).length).toBe(1);
    expect(h).toContain('href="/ads/runs/runA?ad=ad2"');
  });
});

describe("pack page: ?ad= scrolls to and highlights the ad, never opens the editor", () => {
  it("run screen uses the focus hook only when it is not the editor-pass return; the card carries the id", () => {
    const run = read("src/components/ads/run-screen.tsx");
    expect(run).toContain('useFocusAd(qs.get("bought") === "editor_pass" ? null : qs.get("ad")');
    expect(run).toContain('const openEditAdId = qs.get("bought") === "editor_pass" ? qs.get("ad") : null;');
    expect(read("src/components/ads/ad-card.tsx")).toContain("id={`ad-${ad.id}`}");
    expect(read("src/components/ads/use-focus-ad.ts")).toContain("scrollIntoView");
  });
});

describe("Ad Coach empty state", () => {
  const access = { mode: "unlimited", canReview: true, reason: "ok" } as CoachAccess;
  const screen = (home: CoachHome) =>
    renderToStaticMarkup(createElement(CoachScreen, {
      home, loadError: null, current: null, files: [], note: "", error: null, failedSend: false, busy: null, drag: false, askUrl: false, url: "",
      on: { addFiles: () => undefined, removeFile: () => undefined, setNote: () => undefined, setDrag: () => undefined, setUrl: () => undefined, submit: () => undefined, more: () => undefined, newCheckup: () => undefined, open: () => undefined, reload: () => undefined },
    }));
  it("'Haven't posted yet? Here's how' links to the newest pack's guide, above the upload steps", () => {
    const h = screen({ access, reviews: [], defaultUrl: null, guideHref: "/ads/runs/run1#launch-guide" });
    expect(h).toContain("Haven&#x27;t posted yet?");
    expect(h).toContain('href="/ads/runs/run1#launch-guide"');
    expect(h.indexOf("Haven&#x27;t posted yet?")).toBeLessThan(h.indexOf("Open your ad results in Meta Ads Manager."));
  });
  it("no finished pack: no link", () => {
    expect(screen({ access, reviews: [], defaultUrl: null, guideHref: null })).not.toContain("posted yet");
  });
});
