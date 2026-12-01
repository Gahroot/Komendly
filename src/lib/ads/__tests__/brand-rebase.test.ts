// A refresh landing while the profile editor is open must not lose what was typed, nor save the old value over the refreshed one.
import { describe, expect, it } from "vitest";
import { changedFields, rebaseDraft, type BrandForm } from "../brand-form";

const form = (o: Partial<BrandForm> = {}): BrandForm => ({ name: "A", colors: [{ hex: "#111111", role: "primary" }], fonts: [], audience: "a", mainOffer: "o", landingPage: "https://a.com", voice: "v", pains: [], proof: [], facts: [], ...o });

describe("rebaseDraft", () => {
  it("untouched parts take the refreshed values; typed parts stay as typed", () => {
    const prev = form();
    const draft = form({ mainOffer: "my offer" }); // typed, not saved yet
    const next = form({ name: "New name", mainOffer: "site offer", facts: [{ claim: "Open Saturdays", sourceUrl: "u", quote: "q" }] });
    const out = rebaseDraft(prev, draft, next);
    expect(out.name).toBe("New name");
    expect(out.facts).toHaveLength(1);
    expect(out.mainOffer).toBe("my offer");
  });
  it("saving afterwards sends only what the person typed, so a refreshed part is not marked as edited", () => {
    const prev = form();
    const next = form({ name: "New name" });
    const out = rebaseDraft(prev, form({ voice: "calm" }), next);
    expect(Object.keys(changedFields(next, out))).toEqual(["voice"]);
  });
  it("with nothing typed, the draft is simply the new saved profile", () => {
    const prev = form();
    const next = form({ audience: "new" });
    expect(rebaseDraft(prev, prev, next)).toEqual(next);
  });
});
