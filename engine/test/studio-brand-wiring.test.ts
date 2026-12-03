import { describe, expect, it } from "vitest";
import { studioBrandPick } from "../src/studio/brand-pick";
import { studioBrief, turnPrompt } from "../src/studio/brief";
import { conceptPrompt, CONCEPT_SYSTEM } from "../src/studio/creative";
import { WORLD_SYSTEM } from "../src/studio/brand-world";
import { CLEAN_SCENES, MOTION_SHORT } from "../src/studio/look-rules";

const at = (m: number) => new Date(Date.UTC(2026, 10, 20, 12, m));
const PROFILES = [
  { id: "easefolio", url: "https://easefolio.com", updatedAt: at(59), name: "Easefolio" },
  { id: "komendly", url: "https://www.komendly.com/", updatedAt: at(58), name: "Komendly" },
  { id: "proteam", url: "https://proteamcarpetcare.com/", updatedAt: at(10), name: "Pro Team Carpet Care" },
];

describe("studio brand wiring", () => {
  it("the named site wins over the latest updated profile", () => {
    expect(studioBrandPick({ text: "Make a hype video ad for my website: Komendly.com", profiles: PROFILES })).toEqual({ profileId: "komendly", missingHost: null, contentHosts: [] });
  });
  it("a named site with no profile goes brandless, never another brand", () => {
    expect(studioBrandPick({ text: "Make a testimonial video for wearedobi.com", profiles: PROFILES })).toMatchObject({ profileId: null, missingHost: "wearedobi.com" });
  });
  it("no site named: the latest profile, except for a client", () => {
    expect(studioBrandPick({ text: "Make a promo for my bakery", profiles: PROFILES }).profileId).toBe("easefolio");
    expect(studioBrandPick({ text: "Make a promo for my bakery", profiles: PROFILES, forClient: true }).profileId).toBeNull();
  });
  it("a customer's site in a testimonial is content, not the brand", () => {
    const p = studioBrandPick({ text: "Make a testimonial ad for my business komendly.com. The customer runs proteamcarpetcare.com.", profiles: PROFILES });
    expect(p.profileId).toBe("komendly");
    expect(p.contentHosts).toEqual(["proteamcarpetcare.com"]);
  });
  it("a launch video uses only the launched site", () => {
    expect(studioBrandPick({ text: "launch for komendly.com", profiles: PROFILES, launchUrl: "https://proteamcarpetcare.com/new" }).profileId).toBe("proteam");
    expect(studioBrandPick({ text: "", profiles: PROFILES, launchUrl: "https://acme.io" })).toMatchObject({ profileId: null, missingHost: "acme.io" });
  });
  it("the brief and the concept tell the agent to use a missing brand's look only if it can see it", () => {
    const b = studioBrief({ brand: null, uploads: [], paid: true, missingBrandSite: "wearedobi.com", contentSites: ["acme.com"] });
    expect(b).toMatch(/wearedobi\.com.*no brand profile.*only if you can actually see it/);
    expect(b).toMatch(/acme\.com is content/);
    expect(conceptPrompt({ userText: "ad", missingBrandSite: "wearedobi.com" })).toMatch(/wearedobi\.com.*Never borrow another business's branding/);
  });
  it("every stage carries the look rules and the clean-scenes sentence verbatim", () => {
    expect(CLEAN_SCENES).toBe("Ensure all scene changes are clean.");
    const brief = studioBrief({ brand: null, uploads: [], paid: true });
    for (const t of [CONCEPT_SYSTEM, WORLD_SYSTEM, brief, turnPrompt({ userText: "hi", firstTurn: true, attached: [], concept: true })]) {
      expect(t).toContain("Ensure all scene changes are clean.");
      expect(t).toMatch(/must never hide a face|never hides a face/);
      expect(t).toMatch(/foreign accent hues/);
      expect(t).toMatch(/safe area/);
    }
    // The world carries a brand-built graphic language the juniors animate (no longer atmosphere only).
    expect(WORLD_SYSTEM).toMatch(/Graphic language/);
    expect(WORLD_SYSTEM).not.toMatch(/No invented motifs/);
    expect(conceptPrompt({ userText: "ad", brand: { name: "Perrdaht", colors: [{ hex: "#05796c" }] } })).toMatch(/use ONLY these colours/);
  });
  it("new videos carry the motion standard; revisions keep their look", () => {
    for (const t of [CONCEPT_SYSTEM, studioBrief({ brand: null, uploads: [], paid: true })]) expect(t).toMatch(/static photo \+ centred fading text/);
    expect(CONCEPT_SYSTEM).toMatch(/\*\*Motion idea\*\*/);
    expect(turnPrompt({ userText: "hi", firstTurn: true, attached: [], concept: true })).toContain(MOTION_SHORT);
    expect(turnPrompt({ userText: "make it blue", firstTurn: false, attached: [] })).not.toContain(MOTION_SHORT);
  });
});
