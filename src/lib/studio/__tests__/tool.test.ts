import { describe, expect, it } from "vitest";
import { normalizeToolSite, pickToolSamples, sampleTrade, studioToolDailyCap, studioToolHref, studioToolPrompt, STUDIO_TOOL_MESSAGES, StudioToolInput } from "../tool";

describe("studio tool", () => {
  it("reads the daily cap from env, default 40", () => {
    expect(studioToolDailyCap({})).toBe(40);
    expect(studioToolDailyCap({ STUDIO_TOOL_DAILY_CAP: "12" })).toBe(12);
    expect(studioToolDailyCap({ STUDIO_TOOL_DAILY_CAP: "0" })).toBe(0);
    expect(studioToolDailyCap({ STUDIO_TOOL_DAILY_CAP: "nope" })).toBe(40);
  });

  it("normalizes web addresses", () => {
    expect(normalizeToolSite("acme.com")).toBe("https://acme.com/");
    expect(normalizeToolSite("http://acme.com/x")).toBe("http://acme.com/x");
    expect(normalizeToolSite("localhost")).toBeNull();
    expect(normalizeToolSite("ftp://acme.com")).toBeNull();
    expect(normalizeToolSite("")).toBeNull();
  });

  it("builds the prompt and keeps it through sign-up", () => {
    const p = studioToolPrompt({ sentence: "  a 10-second ad  for our AC tune-up ", site: "https://cool.com/" });
    expect(p).toBe("a 10-second ad for our AC tune-up\nUse my brand: logo and colors from my website. My website: https://cool.com/");
    expect(studioToolPrompt({ sentence: "a promo", site: null })).toBe("a promo");
    const signedIn = studioToolHref(p, true);
    expect(signedIn.startsWith("/studio?prompt=")).toBe(true);
    expect(signedIn.endsWith("&from=animated-video-ad")).toBe(true);
    const out = new URL(studioToolHref(p, false), "https://x.test");
    expect(out.pathname).toBe("/register");
    expect(new URL(out.searchParams.get("next")!, "https://x.test").searchParams.get("prompt")).toBe(p);
  });

  it("picks 2 real samples for the trade", () => {
    expect(pickToolSamples("a 10-second ad for our spring AC tune-up special", null).map((e) => e.id)).toEqual(["plumber", "roofer"]);
    expect(pickToolSamples("storm special", "https://bestroofing.com").map((e) => e.id)[0]).toBe("roofer");
    expect(pickToolSamples("new cookie flavor", null).map((e) => e.id)).toEqual(["dessert", "landscaper"]);
    expect(pickToolSamples("something", null)).toHaveLength(2);
    expect(sampleTrade(pickToolSamples("teeth cleaning", null)[0])).toBe("Dentist");
  });

  it("validates input and has a message per failure", () => {
    expect(StudioToolInput.safeParse({ sentence: "hi" }).success).toBe(false);
    expect(StudioToolInput.parse({ sentence: "a promo" }).website).toBe("");
    for (const m of Object.values(STUDIO_TOOL_MESSAGES)) expect(m).not.toMatch(/one-click/i);
  });
});
