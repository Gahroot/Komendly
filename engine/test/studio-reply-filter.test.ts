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

describe("links to the agent's own files", () => {
  it("keep the words, drop the link; real web links stay", async () => {
    const { userFacingText } = await import("../src/studio/events");
    expect(userFacingText("[Watch The Glam Room’s 30-second story ad](renders/the-glam-room-saturday-v2.mp4). It opens on a chandelier.")).toBe("Watch The Glam Room’s 30-second story ad. It opens on a chandelier.");
    expect(userFacingText("Music by [Kevin MacLeod](https://incompetech.com).")).toBe("Music by [Kevin MacLeod](https://incompetech.com).");
  });
});

describe("links to the agent's sandbox never reach the user (12 Dec: '[Watch the ad](sandbox:[file]j1/…/x.mp4)' showed live)", () => {
  it("scrub drops the link, streaming holds a half-written link until it closes", async () => {
    const { scrub, StudioEventMapper } = await import("../src/studio/events");
    expect(scrub("[Watch Kodiak’s ad](sandbox:/Users/x/project/thaw/renders/Kodiak-v2.mp4) A furnace dies.")).toBe("Watch Kodiak’s ad A furnace dies.");
    expect(scrub("See [the site](https://kodiak.example) now")).toBe("See [the site](https://kodiak.example) now");
    const rows: Array<{ type: string; data: { text?: string } }> = [];
    let t = 0;
    const m = new StudioEventMapper((r) => rows.push(...(r as unknown as typeof rows)), () => (t += 1000), 100);
    for (const d of ["The text is clean. [Watch ", "the ad](sand", "box:/tmp/a/project/renders/x.mp4) ", "Frost creeps in."]) m.handle({ type: "text_delta", text: d } as never);
    m.flush();
    const shown = rows.filter((r) => r.type === "text_delta").map((r) => r.data.text).join("");
    expect(shown).toBe("The text is clean. Watch the ad Frost creeps in.");
  });
});

describe("sandbox links with a line break or cut off mid-way", () => {
  it("keep the words, drop the link", async () => {
    const { scrub } = await import("../src/studio/events");
    expect(scrub("[Watch Kodiak’s ad](sandbox:\n/var/app/j1/c/project/thaw/renders/K.mp4) A furnace dies.")).toBe("Watch Kodiak’s ad A furnace dies.");
    expect(scrub("Here: [Watch Kodiak’s ad](sandbox:/app/j1/c/project/thaw/renders/K.mp4")).toBe("Here: Watch Kodiak’s ad");
    expect(scrub("see /Users/me/.ezcoder/auth.json")).toBe("see [file]");
  });
});
