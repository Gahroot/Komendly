import { describe, expect, it } from "vitest";
import { chooseBrandProfile, namedSites, pickBrandHost, siteHost } from "../src/studio/brand-pick";

const PROMPT2 = `Let's turn devstorage/capcut-renders/max testimonial komendly.mp4 into an ad. For about 25 seconds:
0–3s, hook text over his face ... 22–28s, CTA: "Get your free ad pack at komendly.com/free-ads," with the Ozzy end card.
use local project /komendly ozzy branding. Make sure every scene change is clean.
Max Sherrod MaxteriorsLighting.com Birmingham, MI
i want it in both 9:16 and 16:9 for meta ads`;

const d = (s: string) => new Date(s);
const PROFILES = [
  { id: "easefolio", url: "https://easefolio.com/", updatedAt: d("2026-12-02T20:12:27Z") },
  { id: "fernwood", url: "https://fernwood-yard-garden.komendly.com/", updatedAt: d("2026-11-28T16:59:08Z") },
  { id: "komendly", url: "https://www.komendly.com/", updatedAt: d("2026-11-19T17:29:55Z") },
  { id: "maxteriors", url: "https://maxteriorslighting.com/.well-known/sgcaptcha/?r=%2F", updatedAt: d("2026-11-19T17:46:46Z") },
  { id: "proteam", url: "https://proteamcarpetcare.com/", updatedAt: d("2026-12-02T19:13:26Z"), name: "Pro Team Carpet Care" },
  { id: "maxname", url: "https://maxteriorslighting.com/", updatedAt: d("2026-11-01T00:00:00Z"), name: "Maxteriors Lighting (from maxteriorslighting.com)" },
];

describe("studio brand pick", () => {
  it("reads hosts from URLs and bare domains, not file names or emails", () => {
    expect(siteHost("https://www.Komendly.com/free")).toBe("komendly.com");
    expect(siteHost("komendly.mp4")).toBeNull();
    expect(namedSites("see max testimonial komendly.mp4, mail me at a@b.com, or visit Komendly.com/free-ads").map((s) => s.host)).toEqual(["komendly.com"]);
    expect(namedSites(PROMPT2).map((s) => s.host)).toEqual(["komendly.com", "maxteriorslighting.com"]);
  });

  it("a hype ad 'for my website: Komendly.com' uses Komendly's profile, not the latest updated one", () => {
    const c = chooseBrandProfile("Make a hype video ad that is super fast cuts and energetic for my website: Komendly.com let people know about 10 free ads", PROFILES);
    expect(c).toMatchObject({ kind: "named", profileId: "komendly", host: "komendly.com" });
  });

  it("'promotional video for https://komendly.com' picks Komendly", () => {
    expect(chooseBrandProfile("Create a polished 25-30 second vertical 9:16 promotional video for https://komendly.com that shows how it works", PROFILES)).toMatchObject({ kind: "named", profileId: "komendly" });
  });

  it("prompt-2: the brand is Komendly (CTA + 'komendly ozzy branding'); the customer's site is content", () => {
    expect(pickBrandHost(PROMPT2)).toBe("komendly.com");
    const c = chooseBrandProfile(PROMPT2, PROFILES);
    expect(c).toMatchObject({ kind: "named", profileId: "komendly", content: [{ host: "maxteriorslighting.com", profileId: "maxteriors" }] });
  });

  it("a named site without a profile never borrows another brand", () => {
    expect(chooseBrandProfile("Make an ad for my site acmeplumbing.com", PROFILES)).toMatchObject({ kind: "missing", host: "acmeplumbing.com" });
  });

  it("subdomains are different sites", () => {
    expect(chooseBrandProfile("promo for fernwood-yard-garden.komendly.com", PROFILES)).toMatchObject({ kind: "named", profileId: "fernwood" });
  });

  it("no site named: a business name on file wins, else the latest profile", () => {
    expect(chooseBrandProfile("Make a 15-second promo video for Pro Team Carpet Care.", PROFILES)).toEqual({ kind: "by-name", profileId: "proteam", content: [] });
    expect(chooseBrandProfile("Make an ad for maxteriors lighting", PROFILES)).toEqual({ kind: "by-name", profileId: "maxname", content: [] });
    expect(chooseBrandProfile("Make a 15-second promo video for my bakery.", PROFILES)).toEqual({ kind: "latest", profileId: "easefolio", content: [] });
  });

  it("the latest of several profiles for the same site", () => {
    const two = [...PROFILES, { id: "komendly-new", url: "https://komendly.com", updatedAt: d("2026-12-01T00:00:00Z") }];
    expect(chooseBrandProfile("ad for komendly.com", two)).toMatchObject({ profileId: "komendly-new" });
  });
});
