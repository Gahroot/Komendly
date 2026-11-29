import { describe, expect, it } from "vitest";
import { adTextFile, LAUNCH_GUIDE_STEPS } from "../launch-guide";

describe("launch guide", () => {
  it("has 5 short steps", () => {
    expect(LAUNCH_GUIDE_STEPS).toHaveLength(5);
    for (const s of LAUNCH_GUIDE_STEPS) expect(s.text.split(/\s+/).length).toBeLessThan(50);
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
    expect(t).toContain("2. Open Meta Ads Manager: Open Meta Ads Manager and click Create.");
    expect(t).toContain("https://adsmanager.facebook.com");
    expect(t).not.toContain("button below");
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

describe("copy text and screenshots (RF-029)", () => {
  it("copies primary text then headline; headline only when there is no body", async () => {
    const { adCopyText } = await import("../launch-guide");
    expect(adCopyText({ headline: " Fresh bread ", body: "Order tonight." })).toBe("Primary text:\nOrder tonight.\n\nHeadline:\nFresh bread");
    expect(adCopyText({ headline: "Fresh bread", body: null })).toBe("Headline:\nFresh bread");
  });
  it("the Monday swap allows a screenshot and points to Copy text; no 'one-click'", async () => {
    const { WEEKLY_SWAP_STEPS, LAUNCH_GUIDE_STEPS } = await import("../launch-guide");
    const all = [...WEEKLY_SWAP_STEPS, ...LAUNCH_GUIDE_STEPS].map((s) => s.text).join(" ");
    expect(WEEKLY_SWAP_STEPS[0].text).toMatch(/or take a screenshot/);
    expect(all).toMatch(/Copy text/);
    expect(all).not.toMatch(/one-click/i);
  });
});
