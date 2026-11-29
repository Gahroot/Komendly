import { describe, expect, it } from "vitest";
import { ADS_SIGNUP_LANDING, remixHref, remixStudioPath, safeAppNext } from "../safe-next";

describe("safeAppNext", () => {
  it("keeps same-origin paths and rejects the rest", () => {
    expect(safeAppNext("/ads/start?url=x")).toBe("/ads/start?url=x");
    expect(safeAppNext("/studio")).toBe("/studio");
    expect(safeAppNext(null)).toBe("/dashboard");
    expect(safeAppNext("//evil.com")).toBe("/dashboard");
    expect(safeAppNext("/\\evil.com")).toBe("/dashboard");
    expect(safeAppNext("https://evil.com")).toBe("/dashboard");
    expect(safeAppNext("/login?next=/x")).toBe("/dashboard");
  });
});

describe("remix sign-up round trip", () => {
  const ad = "https://www.tiktok.com/@brand/video/123?is_from_webapp=1&lang=en";
  it("keeps the encoded ad link through /register?next and back to /studio", () => {
    const href = remixHref(ad, false);
    expect(href.startsWith("/register?next=")).toBe(true);
    // What OzzyAuth does: read ?next (URLSearchParams decodes once) -> safeAppNext.
    const next = safeAppNext(new URL(href, "https://www.komendly.com").searchParams.get("next"));
    expect(next).toBe(remixStudioPath(ad));
    // Studio reads ?remix and gets the original link back intact.
    expect(new URL(next, "https://www.komendly.com").searchParams.get("remix")).toBe(ad);
    // The login <-> register toggle re-encodes the same way.
    expect(new URL(`/login?next=${encodeURIComponent(next)}`, "https://x.io").searchParams.get("next")).toBe(next);
  });
  it("signed in goes straight to Studio", () => {
    expect(remixHref(ad, true)).toBe(remixStudioPath(ad));
  });
  it("rejects control characters and off-site targets", () => {
    expect(safeAppNext("/\t/evil.com")).toBe("/dashboard");
    expect(safeAppNext("/\n/evil.com")).toBe("/dashboard");
    expect(safeAppNext(`//evil.com/studio?remix=x`)).toBe("/dashboard");
  });
});

describe("ads sign-up landing", () => {
  it("lands on /ads/app without ?next and keeps a real next", () => {
    expect(safeAppNext(null, safeAppNext(ADS_SIGNUP_LANDING))).toBe("/ads/app");
    expect(safeAppNext("/ads/start?url=x", ADS_SIGNUP_LANDING)).toBe("/ads/start?url=x");
    expect(safeAppNext("//evil.com", ADS_SIGNUP_LANDING)).toBe("/ads/app");
  });
});

describe("withQuery (login redirect keeps the query)", () => {
  it("appends every search param, arrays too, and survives safeAppNext", async () => {
    const { withQuery } = await import("../safe-next");
    expect(withQuery("/ads/app", {})).toBe("/ads/app");
    expect(withQuery("/ads/app", undefined)).toBe("/ads/app");
    const p = withQuery("/ads/runs/r1", { offer: "autopilot", utm_source: "email", tag: ["a", "b"], skip: undefined });
    expect(p).toBe("/ads/runs/r1?offer=autopilot&utm_source=email&tag=a&tag=b");
    const login = `/ads/login?next=${encodeURIComponent(p)}`;
    expect(safeAppNext(new URL(login, "https://www.komendly.com").searchParams.get("next"))).toBe(p);
    expect(withQuery("/x?a=1", { b: "2&c=3" })).toBe("/x?a=1&b=2%26c%3D3");
  });
});
