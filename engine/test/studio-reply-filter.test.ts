import { describe, expect, it } from "vitest";
import { finalReply, userFacingText } from "../src/studio/events";

describe("studio reply filter: no backstage talk", () => {
  it("drops sentences about the concept, the director or the brand world", () => {
    const t = "Your 15-second promo is ready. I used the supplied green control-room concept. I used Komendly's live-site branding rather than the supplied concept's unrelated spa materials. Want a calmer version?";
    expect(userFacingText(t)).toBe("Your 15-second promo is ready. Want a calmer version?");
    expect(userFacingText("I followed concept.md closely. The brand world gave it depth. Your art director's notes are in. Bold teal headline, upbeat music.")).toBe("Bold teal headline, upbeat music.");
    expect(userFacingText("The creative director asked for warmer light, so I added it.")).toBe("");
  });
  it("keeps plain creative sentences", () => {
    expect(userFacingText("Here's your ad with bold teal type and your phone number at the end.")).toBe("Here's your ad with bold teal type and your phone number at the end.");
  });
  it("falls back to a plain line when nothing is left", () => {
    expect(finalReply("I built the supplied concept.", { delivered: true, asked: false })).toBe("Here's your video.");
  });
});
