import { describe, expect, it } from "vitest";
import { adCopyParts, adTextFile, LAUNCH_GUIDE_GOOD, LAUNCH_GUIDE_SIZES, LAUNCH_GUIDE_STEPS, launchGuideSteps } from "../launch-guide";

describe("launch guide", () => {
  it("has 6 short steps, starting with what you need before you start", () => {
    expect(LAUNCH_GUIDE_STEPS).toHaveLength(6);
    expect(LAUNCH_GUIDE_STEPS[0]).toMatchObject({ id: "before", title: "Before you start" });
    expect(LAUNCH_GUIDE_STEPS[0].text).toMatch(/Facebook Page.*Meta ads account.*card on file/);
    expect(LAUNCH_GUIDE_STEPS[0].text).toContain("post one ad as a normal Facebook or Instagram post");
    expect(LAUNCH_GUIDE_STEPS[0].links?.map((l) => l.href)).toEqual(["https://www.facebook.com/pages/create", "https://adsmanager.facebook.com"]);
    for (const s of LAUNCH_GUIDE_STEPS) expect(s.text.split(/\s+/).length).toBeLessThan(50);
  });
  it("uses plain words: no ad-set, Advantage+, placements or CTR jargon, and no unmeasured time claims", () => {
    const all = [...LAUNCH_GUIDE_STEPS.map((s) => `${s.title} ${s.text}`), ...LAUNCH_GUIDE_SIZES.map((z) => z.where), ...LAUNCH_GUIDE_GOOD].join(" ");
    expect(all).not.toMatch(/ad set|Advantage\+|placements|\bCTR\b|click-through|customi[sz]e/i);
    expect(all).not.toMatch(/\d+[- ]minutes?|in minutes|unlimited|guarantee|one-click/i);
  });
  it("a known goal gives one answer for the Create screen; 'auto' with no pick keeps the either/or line", () => {
    const manager = (i: Parameters<typeof launchGuideSteps>[0]) => launchGuideSteps(i).find((s) => s.id === "manager")?.text ?? "";
    expect(manager({ goal: "auto", resolvedGoal: "leads" })).toContain("Pick Leads (Ozzy chose this for your ads)");
    expect(manager({ goal: "sales", resolvedGoal: "sales" })).toContain("Pick Sales (you chose this for your ads)");
    expect(manager({ goal: "app_installs" })).toContain("Pick App promotion");
    expect(manager({ goal: "auto", resolvedGoal: null })).toContain("Pick Sales if people buy on your website. Pick Leads if they call, book or fill in a form.");
    expect(manager({})).toBe(LAUNCH_GUIDE_STEPS.find((s) => s.id === "manager")?.text);
  });
  it("the last step is the one that sends results to the coach", () => {
    expect(LAUNCH_GUIDE_STEPS.at(-1)?.id).toBe("wait");
  });
  it("ad-text.txt pairs each ad's files with its copy and skips ads with no files", () => {
    const t = adTextFile("Joe's Bakery", [
      { files: ["ad-01-problem_aware-1x1.png"], headline: "Fresh bread by 7am", body: "Order tonight, pick up warm.", cta: "Order now" },
      { files: [], headline: "Locked one", body: null, cta: null },
      { files: ["ad-02-most_aware-1x1.png"], headline: "Sourdough Saturdays", body: null, cta: null },
    ]);
    expect(t).toContain("Your ads for Joe's Bakery");
    expect(t).toContain("--- ad-01-problem_aware-1x1.png\r\nHeadline: Fresh bread by 7am\r\nPrimary text: Order tonight, pick up warm.\r\nButton idea: Order now");
    expect(t).not.toContain("Locked one");
    expect(t).toContain("Headline: Sourdough Saturdays");
  });
});

describe("launch guide file text", () => {
  it("gives the Ads Manager address in the file, not 'button below'", () => {
    const t = adTextFile("X", []);
    expect(t).toContain("3. Open Meta Ads Manager: Open Meta Ads Manager and tap Create.");
    expect(t).toContain("https://adsmanager.facebook.com");
    expect(t).not.toContain("button below");
  });
});

describe("ad-text.txt layout", () => {
  const ads = [
    { files: ["Feed-4x5/fresh-bread.png", "Stories-9x16/fresh-bread.png"], headline: "Fresh bread", body: "Order tonight.", cta: null },
  ];
  it("says START HERE, names the folders, keeps the labels (it is a file to read) and the website link", () => {
    const t = adTextFile("Joe's Bakery", ads, { goal: "auto", resolvedGoal: "sales", url: "https://joes.example" });
    expect(t).toContain("START HERE\r\nYour pictures are in folders by size. Open Feed-4x5 first.");
    expect(t).toContain("- Stories-9x16:");
    expect(t).toContain("Pick Sales (Ozzy chose this for your ads).");
    expect(t).toContain("Your website link: https://joes.example");
    expect(t).toContain("--- Feed-4x5/fresh-bread.png, Stories-9x16/fresh-bread.png\r\nHeadline: Fresh bread\r\nPrimary text: Order tonight.");
    expect(t).not.toContain("tap Save to phone");
    expect(t).toContain("1. Before you start:");
    expect(t).toContain("https://www.facebook.com/pages/create");
  });
  it("names no folders when the files are not in any (agency names)", () => {
    expect(adTextFile("X", [{ files: ["x_w1_01-4x5.png"], headline: "H", body: null, cta: null }])).not.toContain("folders by size");
  });
});

describe("weekly swap guide", () => {
  it("covers coach, turning losers off and adding new ads, with no result promises", async () => {
    const { WEEKLY_SWAP_STEPS } = await import("../launch-guide");
    const all = WEEKLY_SWAP_STEPS.map((s) => `${s.title} ${s.text}`).join(" ");
    expect(WEEKLY_SWAP_STEPS).toHaveLength(3);
    expect(all).toMatch(/Ozzy Ad Coach/);
    expect(all).toMatch(/turn off|Turn the losers off/i);
    expect(all).toMatch(/same ad set/);
    expect(all).not.toMatch(/guarantee|leads guaranteed|more sales/i);
  });
});

describe("copy buttons (RF-005)", () => {
  it("puts only the words on the clipboard, never a label", () => {
    expect(adCopyParts({ headline: " Fresh bread ", body: " Order tonight. " })).toEqual({ main: "Order tonight.", headline: "Fresh bread" });
    expect(adCopyParts({ headline: "Fresh bread", body: null })).toEqual({ main: null, headline: "Fresh bread" });
    expect(adCopyParts({ headline: "H", body: "  " }).main).toBeNull();
  });
  it("the Monday swap allows a screenshot; no 'one-click'", async () => {
    const { WEEKLY_SWAP_STEPS } = await import("../launch-guide");
    const all = [...WEEKLY_SWAP_STEPS, ...LAUNCH_GUIDE_STEPS].map((s) => s.text).join(" ");
    expect(WEEKLY_SWAP_STEPS[0].text).toMatch(/or take a screenshot/);
    expect(LAUNCH_GUIDE_STEPS.find((s) => s.id === "ads")?.text).toMatch(/Copy buttons/);
    expect(all).not.toMatch(/one-click/i);
  });
});
