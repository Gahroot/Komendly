import { describe, expect, it } from "vitest";
import { adSetPlan, countryFromLocale, ctaLabel, defaultPublishGoal, landingHostOf, suggestedDailyBudget, toMinorUnits } from "../publish-options";

describe("publish options", () => {
  it("guesses the country from the browser locale", () => {
    expect(countryFromLocale("en-GB")).toBe("GB");
    expect(countryFromLocale("de")).toBe("DE");
    expect(countryFromLocale("xx-ZZ")).toBe("US");
    expect(countryFromLocale(undefined)).toBe("US");
  });

  it("converts budgets to Meta minor units", () => {
    expect(toMinorUnits(15, "USD")).toBe(1500);
    expect(toMinorUnits(12.5, "eur")).toBe(1250);
    expect(toMinorUnits(2000, "JPY")).toBe(2000);
    expect(suggestedDailyBudget("USD")).toBe(15);
    expect(suggestedDailyBudget("JPY")).toBeNull();
  });

  it("prefills the goal from the run", () => {
    expect(defaultPublishGoal("leads")).toBe("leads");
    expect(defaultPublishGoal("auto")).toBe("traffic");
    expect(defaultPublishGoal("app_installs")).toBe("traffic");
  });

  it("plans one ad set per placement", () => {
    const plan = adSetPlan([{ ratios: ["4:5", "1:1", "9:16"] }, { ratios: ["4:5"] }], ["4:5", "1:1", "9:16"]);
    expect(plan).toEqual([{ label: "Feed", ratios: ["1:1", "4:5"], ads: 2 }, { label: "Stories & Reels", ratios: ["9:16"], ads: 1 }]);
    expect(adSetPlan([{ ratios: ["9:16"] }], ["4:5"])).toEqual([]);
  });
});

describe("fromMinorUnits", () => {
  it("reverses toMinorUnits", async () => {
    const { fromMinorUnits } = await import("../publish-options");
    expect(fromMinorUnits(1500, "USD")).toBe(15);
    expect(fromMinorUnits(2000, "JPY")).toBe(2000);
  });
});

describe("ctaLabel", () => {
  it("shows the button text Meta will show for the ad's own words", () => {
    expect(ctaLabel("Shop now")).toBe("Shop Now");
    expect(ctaLabel("Learn more")).toBe("Learn More");
    expect(ctaLabel("Get a quote")).toBe("Get Quote");
  });
  it("falls back to Learn More when there is nothing to go on", () => {
    expect(ctaLabel(null)).toBe("Learn More");
    expect(ctaLabel(undefined)).toBe("Learn More");
    expect(ctaLabel("")).toBe("Learn More");
  });
});

describe("landingHostOf", () => {
  it("drops the scheme, www, path and query", () => {
    expect(landingHostOf("https://www.acme.com/shop?x=1")).toBe("acme.com");
    expect(landingHostOf("http://shop.acme.co.uk/")).toBe("shop.acme.co.uk");
  });
  it("accepts a bare domain", () => {
    expect(landingHostOf("acme.com/sale")).toBe("acme.com");
  });
  it("is null when there is no usable URL", () => {
    expect(landingHostOf(null)).toBeNull();
    expect(landingHostOf("")).toBeNull();
    expect(landingHostOf("http://")).toBeNull();
  });
});
