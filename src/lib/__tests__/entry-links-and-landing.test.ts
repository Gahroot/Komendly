// "Try free" entry points go to the free ads (not the old video sign-up); signed-in people skip the auth forms;
// a lapsed approve link says so; register metadata describes ads.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adsSafeNext, ADS_HOME } from "@/lib/ads/auth-flow";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("entry links", () => {
  it("header, mobile menu, agents and Claude pages no longer send 'try free' to /register", () => {
    expect(read("src/components/studio/studio-nav.tsx")).not.toContain('"/register"');
    expect(read("src/components/studio/studio-nav.tsx")).toContain('href: "/free-ads", label: "Try free"');
    expect(read("src/app/agents/page.tsx")).not.toContain('href="/register"');
    expect(read("src/app/integrations/claude/page.tsx")).not.toContain('href="/register"');
    const header = read("src/components/site-header.tsx");
    expect(header).not.toContain("testimonials#start");
    expect(header).toContain('href: "/free-ads"');
  });
  it("/register without a next lands on the Ad Packs home", () => {
    expect(read("src/app/register/page.tsx")).toContain('<OzzyAuth mode="signup" fallback="/ads/app" />');
  });
  it("register and login metadata describe ads and never type ' | Komendly'", () => {
    const reg = read("src/app/register/layout.tsx");
    expect(reg).not.toMatch(/\| Komendly|video testimonial|first-video-offer/);
    expect(reg).toContain("ready-to-run ads");
    expect(read("src/app/login/layout.tsx")).not.toContain("| Komendly");
  });
});

describe("signed-in visitors skip the ads auth forms", () => {
  it("both pages redirect through the open-redirect guard", () => {
    for (const f of ["src/app/ads/login/page.tsx", "src/app/ads/signup/page.tsx"]) {
      const src = read(f);
      expect(src).toContain("getCurrentUser()");
      expect(src).toMatch(/redirect\(adsSafeNext\(/);
    }
    expect(read("src/app/free-ads/from/[code]/page.tsx")).not.toContain("signedIn={false}");
  });
  it("the guard keeps only same-site paths", () => {
    expect(adsSafeNext("https://evil.example/x")).toBe(ADS_HOME);
    expect(adsSafeNext("//evil.example")).toBe(ADS_HOME);
    expect(adsSafeNext("/ads/runs/abc?x=1")).toBe("/ads/runs/abc?x=1");
    expect(adsSafeNext(undefined)).toBe(ADS_HOME);
  });
});

describe("approve link that has ended", () => {
  it("shows one plain card instead of a 404", () => {
    const src = read("src/app/approve/[token]/page.tsx");
    expect(src).not.toContain("notFound");
    expect(src).toContain("This link has ended");
    expect(src).toContain("Ask the sender for a new one.");
  });
});

describe("lifecycle verify copy", () => {
  it("does not point at a screen that rarely shows", () => {
    const src = read("src/lib/ads/lifecycle/copy.ts");
    expect(src).not.toContain('"Confirm your email" screen');
    expect(src).toContain("Continue to my ads");
  });
});
