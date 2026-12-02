// What the signed-in home and nav actually draw (static markup; the browser-only parts are covered by home-model.test.ts).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RunSummary, WorkspaceView } from "@/lib/ads/run-types";

const hooks = vi.hoisted(() => ({
  runs: { data: undefined, error: undefined } as { data?: { runs: unknown[] }; error?: Error },
  me: { data: undefined, error: undefined } as { data?: unknown; error?: Error },
}));
vi.mock("@/hooks/useAdRuns", () => ({ useAdRuns: () => ({ ...hooks.runs, mutate: () => undefined }) }));
vi.mock("@/hooks/useAdsWorkspace", () => ({ useAdsWorkspace: () => hooks.me }));

import { AdsRecentRuns } from "../ads-recent-runs";
import { AdsAccountCard } from "../ads-account-card";
import { AccountSummary, AdsAccountMenu } from "../ads-account-menu";
import { AdsNav } from "../ads-nav";
import { AdDepartmentSection } from "../ad-department/ad-department-section";
import { HomeMoreTools } from "../home-more-tools";

const src = (f: string) => readFileSync(join(process.cwd(), f), "utf8");
const run = (over: Partial<RunSummary> = {}): RunSummary => ({
  id: "r1", url: "https://www.sweetgreen.com", status: "completed", isTrial: false, createdAt: "2026-11-30T16:44:00.000Z", readyCount: 10, totalCount: 10, ...over,
} as RunSummary);
const me = (over: Partial<WorkspaceView> = {}): WorkspaceView => ({
  id: "w1", name: "Sam", plan: "free", isPaid: false, trialAvailable: false, balance: 10, emailVerified: true, email: "sam@shop.com", trialStatic: 10, expiring: [], unlimitedUntil: null, ...over,
} as WorkspaceView);

beforeEach(() => {
  hooks.runs = { data: undefined, error: undefined };
  hooks.me = { data: undefined, error: undefined };
});

describe("My latest ads", () => {
  it("while loading: skeleton tiles that hold the space, no 'No ads yet' flash", () => {
    const out = renderToStaticMarkup(createElement(AdsRecentRuns, { expected: 3 }));
    expect(out).toContain("My latest ads");
    expect(out).toContain('aria-busy="true"');
    expect((out.match(/data-slot="skeleton"/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(out).not.toContain("No ads here yet");
  });
  it("loaded: each pack is a link to its page with its thumbnails, site, count and date", () => {
    hooks.runs.data = { runs: [run({ thumbs: ["/api/ads/assets/a1/preview", "/api/ads/assets/a2/preview"] })] };
    const out = renderToStaticMarkup(createElement(AdsRecentRuns));
    expect(out).toContain('href="/ads/runs/r1"');
    expect(out).toContain("/api/ads/assets/a1/preview");
    expect(out).toContain("/api/ads/assets/a2/preview");
    expect(out).toContain("sweetgreen.com");
    expect(out).toContain("10 ads");
    expect(out).not.toMatch(/Recent runs|\bruns?\b ·|Ready/);
  });
  it("a pack still being made says so in plain words, with Ozzy's placeholder instead of a picture", () => {
    hooks.runs.data = { runs: [run({ status: "generating", readyCount: 3, totalCount: 10, thumbs: [] })] };
    const out = renderToStaticMarkup(createElement(AdsRecentRuns));
    expect(out).toContain("Making your ads");
    expect(out).toContain("3 of 10 ads");
    expect(out).toContain("/brand/ozzy-creator-focused.png");
  });
  it("a pack with no pictures yet still opens", () => {
    hooks.runs.data = { runs: [run({ thumbs: [] })] };
    expect(renderToStaticMarkup(createElement(AdsRecentRuns))).toContain('href="/ads/runs/r1"');
  });
  it("empty: one short line pointing at the box above", () => {
    hooks.runs.data = { runs: [] };
    const out = renderToStaticMarkup(createElement(AdsRecentRuns));
    expect(out).toContain("No ads here yet. Paste your website above");
    expect(out).not.toContain('href="/ads/runs/');
  });
  it("error: says so and offers 'Try again' in a 44px target", () => {
    hooks.runs.error = new Error("x");
    const out = renderToStaticMarkup(createElement(AdsRecentRuns));
    expect(out).toContain("Couldn&#x27;t load your ads.");
    expect(out).toMatch(/min-h-11[^>]*>Try again/);
  });
  it("shows four packs, then 'Show all N' (44px)", () => {
    hooks.runs.data = { runs: Array.from({ length: 6 }, (_, i) => run({ id: `r${i}` })) };
    const out = renderToStaticMarkup(createElement(AdsRecentRuns));
    expect((out.match(/href="\/ads\/runs\//g) ?? []).length).toBe(4);
    expect(out).toMatch(/min-h-11[^>]*>Show all 6/);
  });
});

describe("credits row", () => {
  it("holds its height while loading and shows the same numbers as the account menu once loaded", () => {
    expect(renderToStaticMarkup(createElement(AdsAccountCard))).toContain("h-[76px]");
    hooks.me.data = me({ balance: 10 });
    const row = renderToStaticMarkup(createElement(AdsAccountCard));
    expect(row).toContain(">10<");
    expect(row).toContain("Free");
    expect(row).not.toMatch(/Upgrade|trial/i);
  });
  it("keeps the real 'Unlimited until' offer line exactly as it was", () => {
    hooks.me.data = me({ unlimitedUntil: "2026-12-08T12:00:00.000Z" });
    expect(renderToStaticMarkup(createElement(AdsAccountCard))).toMatch(/Unlimited until \w{3}, Dec \d/);
    expect(src("src/components/ads/ads-account-card.tsx")).toContain("Unlimited until {new Date(data.unlimitedUntil).toLocaleDateString(undefined, { weekday: \"short\", month: \"short\", day: \"numeric\" })}");
  });
});

describe("account menu", () => {
  it("the button has a clear label, a 44px target and the initial of the email", () => {
    hooks.me.data = me();
    const out = renderToStaticMarkup(createElement(AdsAccountMenu));
    expect(out).toContain('aria-label="Your account: credits, plans and billing, log out"');
    expect(out).toContain("size-11");
    expect(out).toContain(">S<");
  });
  it("opens onto the email, the credits and the plan", () => {
    const out = renderToStaticMarkup(createElement(AccountSummary, { email: "sam@shop.com", data: me({ balance: 7 }) }));
    expect(out).toContain("sam@shop.com");
    expect(out).toContain(">7<");
    expect(out).toContain("credits");
    expect(out).toContain("Free plan");
  });
  it("a $9 or $19 buyer is not 'Free plan': the menu says what they bought", () => {
    const unlocked = renderToStaticMarkup(createElement(AccountSummary, { email: "a@b.co", data: me({ packUnlocked: true }) }));
    expect(unlocked).toContain("Pack unlocked");
    expect(unlocked).not.toContain("Free plan");
    expect(renderToStaticMarkup(createElement(AccountSummary, { email: "a@b.co", data: me({ editPassUntil: "2026-12-20T00:00:00.000Z" }) }))).toMatch(/Editor pass until Dec 20/);
    hooks.me.data = me({ packUnlocked: true });
    expect(renderToStaticMarkup(createElement(AdsAccountCard))).toContain("Pack unlocked");
  });
  it("shows the real 'Unlimited until' line in the menu too", () => {
    const out = renderToStaticMarkup(createElement(AccountSummary, { email: "a@b.co", data: me({ unlimitedUntil: "2026-12-08T12:00:00.000Z" }) }));
    expect(out).toMatch(/Unlimited until/);
  });
  it("lists Plans & billing, Settings and Log out as 44px rows that use the real logout call", () => {
    const s = src("src/components/ads/ads-account-menu.tsx");
    expect(s).toContain("accountMenuLinks(data?.plan)");
    expect(s).toContain("Log out");
    expect(s).toContain('fetch("/api/auth/logout", { method: "POST" })');
    expect(s.match(/min-h-11/g)?.length).toBeGreaterThanOrEqual(2);
    expect(s).toContain("@/components/ui/dropdown-menu");
  });
});

describe("nav", () => {
  it("signed in: plain items, no 'All apps', no 'Your marketing team', account menu present, 44px rows", () => {
    hooks.me.data = me();
    const out = renderToStaticMarkup(createElement(AdsNav, { signedIn: true }));
    for (const label of ["Home", "Your brands", "Ad Coach", "Gifts", "Pricing"]) expect(out).toContain(`>${label}<`);
    expect(out).not.toMatch(/All apps|Your marketing team|Brand profiles|href="\/dashboard"|href="\/ads\/team"/);
    expect(out).toContain('aria-label="Your account');
    expect(out).toContain("h-11");
    expect(src("src/components/ads/ads-mobile-menu.tsx")).toMatch(/flex h-12 items-center rounded-xl/);
    expect(src("src/components/ads/ads-mobile-menu.tsx")).toContain("size-11 sm:hidden");
  });
  it("signed out: Pricing, Blog, Sign in, 'Try free' and no account menu", () => {
    const out = renderToStaticMarkup(createElement(AdsNav, { signedIn: false }));
    expect(out).toContain(">Try free<");
    expect(out).toContain(">Sign in<");
    expect(out).not.toContain('aria-label="Your account');
  });
  it("an agency's 'Your clients' link still shows", () => {
    hooks.me.data = me();
    expect(renderToStaticMarkup(createElement(AdsNav, { signedIn: true, extraLinks: [{ href: "/ads/agency", label: "Your clients" }] }))).toContain(">Your clients<");
  });
});

describe("Ozzy Ad Department card", () => {
  const cards = (member: boolean) => ({
    member,
    cards: (["website_checkup", "ad_plan", "hook_library"] as const).map((kind) => ({ kind, title: kind, valueUsd: 300, blurb: "b", status: "working" as const, generatedAt: null })),
  });
  it("not a member: ONE card, one link to the same pricing page, no dollar 'value' lines", () => {
    const out = renderToStaticMarkup(createElement(AdDepartmentSection, { view: cards(false) }));
    expect(out.match(/Ozzy Ad Department/g)?.length).toBe(1);
    expect(out.match(/href="/g)?.length).toBe(1);
    expect(out).toContain('href="/ads/pricing"');
    expect(out).not.toMatch(/\$\d|value|Unlock with|Ad Department\.|unlimited/i);
  });
  it("member: each tool opens its page when ready, otherwise says Ozzy is working", () => {
    const view = cards(true);
    view.cards[0] = { ...view.cards[0], status: "ready" as never };
    const out = renderToStaticMarkup(createElement(AdDepartmentSection, { view }));
    expect(out).toContain('href="/ads/app/department/website_checkup"');
    expect(out).toContain("Ozzy is working on this");
    expect(out).not.toContain("/ads/pricing");
  });
});

describe("More", () => {
  it("quiet heading, small tiles, 44px+ rows, the competitor form closed until asked", () => {
    const out = renderToStaticMarkup(createElement(HomeMoreTools, { adWatch: { email: "sam@shop.com" } }));
    expect(out).toContain(">More<");
    for (const href of ["/ads/coach", "/ads/brands", "/ads/gifts", "/ads/refer"]) expect(out).toContain(`href="${href}"`);
    expect(out).toContain("Your brands");
    expect(out).toContain('aria-expanded="false"');
    expect(out).not.toContain("<form");
    expect(out).not.toContain("Competitors&#x27; Facebook Pages");
    expect(out).toContain("min-h-[72px]");
  });
  it("no competitor tile when the watch is off", () => {
    expect(renderToStaticMarkup(createElement(HomeMoreTools, {}))).not.toContain("Competitor ad watch");
  });
});

describe("home page copy", () => {
  const page = src("src/app/ads/app/page.tsx");
  it("is built from the section list, with the Studio spell-bar form (not the old url form)", () => {
    expect(page).toContain("homeSections(");
    expect(page).toContain('<StudioUrlForm signedIn variant="home"');
    expect(page).not.toContain("AdsUrlForm");
    expect(page).not.toMatch(/Recent runs|Start a new run|Brand profiles/);
  });
});
