import { describe, expect, it } from "vitest";
import { appsFor } from "../sidebar";

describe("sidebar: Running ads", () => {
  it("appears for paid plans, right after My ads (ads customers) or Ad Packs (everyone else)", () => {
    expect(appsFor(true, true).map((i) => i.label)).toEqual(["Home", "My ads", "Running ads", "Ozzy Studio"]);
    expect(appsFor(false, true).map((i) => i.label)).toEqual(["Home", "Ozzy Studio", "Ad Packs", "Running ads", "Testimonials", "Library"]);
  });
  it("is not there for free accounts (nothing published to look at)", () => {
    expect(appsFor(true, false).map((i) => i.label)).toEqual(["Home", "My ads", "Ozzy Studio"]);
    expect(appsFor(false, false).some((i) => i.label === "Running ads")).toBe(false);
  });
  it("points at /ads/running", () => expect(appsFor(true, true).find((i) => i.label === "Running ads")?.href).toBe("/ads/running"));
});
