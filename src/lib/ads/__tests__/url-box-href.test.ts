import { describe, expect, it } from "vitest";
import { urlBoxNextHref } from "../url-box-href";
import { startHref } from "../url-submit";

describe("urlBoxNextHref", () => {
  it("goes straight to sign-up with the pending run, keeping the UTM params", () => {
    const href = urlBoxNextHref(" joesplumbing.com ", new URLSearchParams("utm_source=examples&utm_medium=gallery&utm_campaign=plumbers&utm_content=url_box&url=x"));
    expect(href).toBe(`${startHref("joesplumbing.com", "auto", false)}&utm_source=examples&utm_medium=gallery&utm_campaign=plumbers&utm_content=url_box`);
    const u = new URL(href, "https://www.komendly.com");
    expect(u.pathname).toBe("/ads/signup");
    expect(u.searchParams.get("next")).toBe("/ads/start?url=joesplumbing.com&goal=auto");
    expect(u.searchParams.get("utm_campaign")).toBe("plumbers");
    expect(u.searchParams.has("url")).toBe(false);
  });
  it("works without UTM params", () => {
    expect(urlBoxNextHref("acme.com", {})).toBe(startHref("acme.com", "auto", false));
  });
});
