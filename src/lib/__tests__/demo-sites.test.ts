import { describe, expect, it } from "vitest";
import { demoSiteRewrite } from "@/lib/demo-sites";

describe("demoSiteRewrite", () => {
  it("serves a demo site on its subdomain", () => {
    expect(demoSiteRewrite("ridgeback-roofing.komendly.com", "/")).toBe("/demo-sites/ridgeback-roofing/index.html");
    expect(demoSiteRewrite("Wagtail-Grooming.komendly.com:443", "/anything")).toBe("/demo-sites/wagtail-grooming/index.html");
    expect(demoSiteRewrite("ridgeback-roofing.komendly.com", "/demo-sites/ridgeback-roofing/logo.svg")).toBeNull();
  });
  it("serves /demo-sites/<slug> on the main host", () => {
    expect(demoSiteRewrite("www.komendly.com", "/demo-sites/crumb-and-kettle")).toBe("/demo-sites/crumb-and-kettle/index.html");
    expect(demoSiteRewrite("www.komendly.com", "/demo-sites/crumb-and-kettle/")).toBe("/demo-sites/crumb-and-kettle/index.html");
  });
  it("ignores everything else", () => {
    expect(demoSiteRewrite("www.komendly.com", "/")).toBeNull();
    expect(demoSiteRewrite("evil.komendly.com", "/")).toBeNull();
    expect(demoSiteRewrite("www.komendly.com", "/demo-sites/unknown")).toBeNull();
  });
});
