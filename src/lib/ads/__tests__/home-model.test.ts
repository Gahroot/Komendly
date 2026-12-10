// Signed-in /ads/* chrome and the /ads/app home, as pure logic: nav items, account menu rows, pack tile words, which sections show.
import { describe, expect, it } from "vitest";
import {
  ACCOUNT_LINKS, accountMenuLinks, adCountLabel, avatarInitial, domainOf, HOME_GOALS, homeGoalLabel, homeSections, isActiveLink,
  navLinks, packName, packStatusLabel, planLabel, showTeamLink, SIGNED_IN_LINKS,
} from "../home-model";
import { AD_GOALS } from "../contracts";
import type { RunStatus } from "../run-types";

describe("signed-in nav", () => {
  const labels = navLinks(true).map((l) => l.label);
  it("is the short list an ads customer needs, in plain words", () => {
    expect(labels).toEqual(["Home", "Your brands", "Ad Coach", "Gifts", "Pricing"]);
  });
  it("no longer drops people into the old dashboard or the paused Autopilot page", () => {
    const hrefs = navLinks(true).map((l) => l.href);
    expect(labels.join("|")).not.toMatch(/All apps|marketing team|Brand profiles/);
    expect(hrefs).not.toContain("/dashboard");
    expect(hrefs).not.toContain("/ads/team");
  });
  it("keeps the same hrefs for pages that exist", () => {
    expect(SIGNED_IN_LINKS.map((l) => l.href)).toEqual(["/ads/app", "/ads/brands", "/ads/coach", "/ads/gifts", "/ads/pricing"]);
  });
  it("page-specific links (agency 'Your clients') go in before Pricing, once", () => {
    const l = navLinks(true, [{ href: "/ads/agency", label: "Your clients" }, { href: "/ads/brands", label: "Brands again" }]);
    expect(l.map((x) => x.label)).toEqual(["Home", "Your brands", "Ad Coach", "Gifts", "Your clients", "Pricing"]);
  });
  it("signed out: Pricing, Blog, Sign in", () => {
    expect(navLinks(false).map((l) => l.label)).toEqual(["Pricing", "Blog", "Sign in"]);
  });
  it("marks the page you are on; a pack and the start screen count as Home", () => {
    expect(isActiveLink("/ads/app", "/ads/app")).toBe(true);
    expect(isActiveLink("/ads/runs/abc", "/ads/app")).toBe(true);
    expect(isActiveLink("/ads/start", "/ads/app")).toBe(true);
    expect(isActiveLink("/ads/brands/xyz", "/ads/brands")).toBe(true);
    expect(isActiveLink("/ads/brandsy", "/ads/brands")).toBe(false);
    expect(isActiveLink(null, "/ads/app")).toBe(false);
  });
});

describe("account menu", () => {
  it("has billing, settings and refer, with the real routes", () => {
    const l = accountMenuLinks("starter");
    expect(l.map((x) => x.label)).toEqual(["Plans & billing", "Give 10, get 10", "Settings"]);
    expect(ACCOUNT_LINKS.billing.href).toBe("/ads/billing");
    expect(ACCOUNT_LINKS.settings.href).toBe("/dashboard/settings"); // the only settings page there is
  });
  it("'Your marketing team' only for people who already have a team plan", () => {
    for (const plan of ["free", "starter", "ad_department", "", undefined]) expect(showTeamLink(plan)).toBe(false);
    expect(showTeamLink("autopilot")).toBe(true);
    expect(showTeamLink("agency")).toBe(false); // Agency has no done-for-you team (TEAM_PLAN_KEYS)
    expect(accountMenuLinks("autopilot").map((x) => x.href)).toContain("/ads/team");
    expect(accountMenuLinks("starter").map((x) => x.href)).not.toContain("/ads/team");
  });
  it("avatar shows one capital letter, a dot until the account loads", () => {
    expect(avatarInitial("sam@shop.com")).toBe("S");
    expect(avatarInitial("  ozzy@x.io")).toBe("O");
    expect(avatarInitial(undefined)).toBe("•");
    expect(avatarInitial("")).toBe("•");
  });
  it("plan names are plain", () => {
    expect(planLabel("free", false)).toBe("Free");
    expect(planLabel("starter", true)).toMatch(/Starter/);
    expect(planLabel("ad_department", true)).toMatch(/Ad Department/);
  });
});

describe("pack tiles", () => {
  it("shows the site, not the address", () => {
    expect(domainOf("https://www.joesplumbing.com/x")).toBe("joesplumbing.com");
    expect(domainOf("joesplumbing.com")).toBe("joesplumbing.com");
    expect(packName({ url: "https://sweetgreen.com", title: undefined })).toBe("sweetgreen.com");
    expect(packName({ url: "https://sweetgreen.com", title: "Weekly Drop · Nov 17" })).toBe("Weekly Drop · Nov 17 · sweetgreen.com");
  });
  it("status words are plain; a finished pack needs none", () => {
    const all: RunStatus[] = ["extracting", "awaiting_confirm", "queued", "generating", "completed", "partial", "failed", "canceled"];
    expect(packStatusLabel("completed")).toBeNull();
    for (const s of all.filter((x) => x !== "completed")) expect(packStatusLabel(s)).toBeTruthy();
    expect(all.map((s) => packStatusLabel(s) ?? "").join(" ")).not.toMatch(/\brun\b|queued|extracting|partial/i);
  });
  it("counts ads in plain words, 'N of M' only while Ozzy is still working", () => {
    expect(adCountLabel({ status: "completed", readyCount: 10, totalCount: 10 })).toBe("10 ads");
    expect(adCountLabel({ status: "generating", readyCount: 3, totalCount: 10 })).toBe("3 of 10 ads");
    expect(adCountLabel({ status: "partial", readyCount: 8, totalCount: 10 })).toBe("8 ads");
    expect(adCountLabel({ status: "completed", readyCount: 1, totalCount: 1 })).toBe("1 ad");
  });
});

describe("goal words", () => {
  it("keep the real goal ids and drop the jargon from the labels", () => {
    for (const g of HOME_GOALS) expect(AD_GOALS).toContain(g.id);
    const text = HOME_GOALS.map((g) => g.label).join(" ");
    expect(text).not.toMatch(/Awareness|Traffic|Premium|Scale|Agency|\brun\b/);
    expect(homeGoalLabel("leads")).toBe("Get enquiries");
    expect(homeGoalLabel("auto")).toBe("Let Ozzy choose");
  });
});

describe("home sections", () => {
  const base = { runCount: 0, paid: false, member: false, hasBridge: false, autopilotOnSale: false };
  it("a first-time account sees only the heading, the form and one line: no sections at all", () => {
    expect(homeSections(base)).toEqual([]);
    expect(homeSections({ ...base, hasBridge: true, autopilotOnSale: true })).toEqual([]);
  });
  it("with packs: latest ads, then credits, then the one department card, then More", () => {
    expect(homeSections({ ...base, runCount: 2 })).toEqual(["latest", "credits", "department", "more"]);
  });
  it("the Autopilot card is hidden for non-members while Autopilot is not on sale, and sits after the department card when it is", () => {
    expect(homeSections({ ...base, runCount: 2 })).not.toContain("weekly");
    expect(homeSections({ ...base, runCount: 2, autopilotOnSale: true })).toEqual(["latest", "credits", "department", "weekly", "more"]);
  });
  it("members see this week's ads before the department card, whatever the sale flag", () => {
    expect(homeSections({ ...base, runCount: 3, paid: true, member: true })).toEqual(["latest", "credits", "weekly", "department", "more"]);
  });
  it("a paid account with no packs yet still gets the rest of the page", () => {
    expect(homeSections({ ...base, paid: true })).toContain("department");
  });
  it("the Studio card shows only when there is one", () => {
    expect(homeSections({ ...base, runCount: 1, hasBridge: true })).toContain("bridge");
    expect(homeSections({ ...base, runCount: 1 })).not.toContain("bridge");
  });
});
