import { describe, expect, it } from "vitest";
import { isPromoStarterTurn, promoBrief, promoStarterMode } from "../src/studio/promo";

const none = { uploads: 0, remix: false, launch: false };
describe("photo-led promo carrier", () => {
  it("is on unless switched off", () => {
    expect(promoStarterMode({})).toBe(true);
    expect(promoStarterMode({ STUDIO_PROMO: "starter" })).toBe(true);
    expect(promoStarterMode({ STUDIO_PROMO: "off" })).toBe(false);
  });
  it("takes a promo for a photo-rich business, not software, clips, remixes or launches", () => {
    expect(isPromoStarterTurn("Make a 15-second vertical promo for perrdaht.com, a window treatment company.", { ...none, photos: 8 })).toBe(true);
    expect(isPromoStarterTurn("Make a 15-second promo video for Pro Team Carpet Care.", { ...none, photos: 6 })).toBe(true);
    expect(isPromoStarterTurn("Make a promo for Pro Team", { ...none, photos: 3 })).toBe(false);
    expect(isPromoStarterTurn("Make a promo video for our SaaS app", { ...none, photos: 9 })).toBe(false);
    expect(isPromoStarterTurn("Make a promo", { ...none, photos: 9, uploads: 1 })).toBe(false);
    expect(isPromoStarterTurn("Make a promo", { ...none, photos: 9, remix: true })).toBe(false);
    expect(isPromoStarterTurn("Make a launch video", { ...none, photos: 9, launch: true })).toBe(false);
  });
  it("tells the agent to build from the carrier and never invent facts", () => {
    const b = promoBrief();
    expect(b).toContain("kit/starters/service-promo.html");
    expect(b).toContain("never invent");
    expect(b).toContain("Do NOT ask the user anything");
  });
});

import { stagedCarrier, stagePromoCarrier } from "../src/studio/promo";
import { motionFindings, PROMO_MOTION } from "../src/studio/frame-qa";
import { mkdtemp, mkdir, readFile, writeFile, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("promo carrier staging", () => {
  it("points the carrier's DATA photos and logo at the brand's files", () => {
    const html = '<x><script type="application/json" id="DATA">{"brand":{"name":"S","logo":"assets/logo.png"},"scenes":[{"type":"hook","photo":{"src":"assets/a.jpg"}},{"type":"tiles","photos":[{"src":"a"},{"src":"b"}]}]}</script></x>';
    const out = stagedCarrier(html, { name: "Maxteriors", logo: "logo.webp", photos: [{ file: "p1.webp", focus: "40% 30%" }, { file: "p2.webp" }] });
    const data = JSON.parse(/id="DATA">([\s\S]*?)<\/script>/.exec(out)![1]!);
    expect(data.brand).toEqual({ name: "Maxteriors", logo: "assets/logo.webp" });
    expect(data.scenes[0].photo).toEqual({ src: "assets/p1.webp", focus: "40% 30%" });
    expect(data.scenes[1].photos.map((p: { src: string }) => p.src)).toEqual(["assets/p2.webp", "assets/p1.webp"]);
  });
  it("stages the real carrier with photos, logo and fonts, once", async () => {
    const p = await mkdtemp(join(tmpdir(), "stage-"));
    await mkdir(join(p, "kit", "starters"), { recursive: true });
    await mkdir(join(p, "kit", "fonts"), { recursive: true });
    await mkdir(join(p, "brand", "photos"), { recursive: true });
    await writeFile(join(p, "kit", "starters", "service-promo.html"), await readFile(join(__dirname, "../src/studio/kit/starters/service-promo.html"), "utf8"));
    await writeFile(join(p, "kit", "fonts", "f.woff2"), "x");
    for (const f of ["a.webp", "b.webp", "c.webp", "d.webp"]) await writeFile(join(p, "brand", "photos", f), "img");
    await writeFile(join(p, "brand", "logo.png"), "logo");
    expect(await stagePromoCarrier(p, { name: "Max", logoFile: "logo.png", photos: [{ file: "a.webp", objectPosition: "10% 20%" }, { file: "b.webp" }, { file: "c.webp" }, { file: "d.webp" }] })).toBe(true);
    const html = await readFile(join(p, "promo", "index.html"), "utf8");
    expect(html).toContain('"src": "assets/a.webp"');
    expect(html).toContain('"logo": "assets/logo.png"');
    await access(join(p, "promo", "assets", "d.webp"));
    await access(join(p, "promo", "kit", "fonts", "f.woff2"));
    expect(await stagePromoCarrier(p, { name: "Max", logoFile: null, photos: [] })).toBe(false);
    // Not this turn's composition until the agent edits it (a dead agent must never deliver the sample copy).
    const { changedComposition } = await import("../src/studio/project");
    expect(await changedComposition(p, Date.now() - 60_000)).toBeNull();
    await writeFile(join(p, "promo", "index.html"), html.replace("Max", "Maxteriors"));
    expect(await changedComposition(p, Date.now() - 60_000)).toBe(join(p, "promo"));
  });
  it("judges a photo promo against the promo motion bar", () => {
    const m = { step: 0.25, changes: [], median: 0.05, movingShare: 0.9, still: [] as [number, number][] };
    expect(motionFindings(m)).toEqual([]);
    expect(motionFindings(m, PROMO_MOTION)[0]?.level).toBe("hard");
    expect(motionFindings({ ...m, median: 0.09 }, PROMO_MOTION)[0]?.level).toBe("hard");
    expect(motionFindings({ ...m, median: 0.13 }, PROMO_MOTION)[0]?.level).toBe("advisory");
    expect(motionFindings({ ...m, median: 0.18 }, PROMO_MOTION)).toEqual([]);
  });
});

describe("promo routing ignores quoted on-screen copy", () => {
  const none = { photos: 0, uploads: 0, remix: false, launch: false };
  it("a lighting promo whose copy says \"One app.\" is still photo-led; a promo for an app is not", () => {
    expect(isPromoStarterTurn('Make a 20-second Reels ad for maxteriorslighting.com. 8-13s: the offer - "Permanent lighting. Every holiday. One app."', { ...none, photos: 8 })).toBe(true);
    expect(isPromoStarterTurn("Make a 20-second promo video for our budgeting app.", { ...none, photos: 8 })).toBe(false);
  });
  it("the promo brief tells the agent a timed plan is the edit", () => {
    expect(promoBrief()).toMatch(/timed plan/);
  });
});

describe("carrier sample copy is a made-up business the engine can spot", () => {
  it("names no real brand, and leftover sample values count as placeholder", async () => {
    const { readFileSync } = await import("node:fs");
    const { placeholderComposition } = await import("../src/studio/turn");
    const html = readFileSync(new URL("../src/studio/kit/starters/service-promo.html", import.meta.url), "utf8");
    expect(html).not.toMatch(/perr.?daht|248\.971|Metro Detroit/i);
    expect(placeholderComposition(html)).toBe(true);
    // Filled in the way the agent does it: only the DATA block changes (the header comment stays as shipped).
    const filled = html.replace(/(<script type="application\/json" id="DATA">)([\s\S]*?)(<\/script>)/, (_m, a: string, d: string, b: string) => a + d.replace(/Lumen &(amp;)? Lace[^"]*|lumenandlace\.example|555\.010\.0134|Sample City/g, "Maxteriors") + b);
    expect(filled).not.toBe(html);
    expect(placeholderComposition(filled)).toBe(false);
    expect(placeholderComposition("<!-- Sample City notes --><div>Maxteriors</div>")).toBe(false);
  });
});

describe("a request with its own creative direction skips the carrier", () => {
  it("concept / POV / long scene-by-scene briefs are their own idea; short asks and beat lists stay on the carrier", async () => {
    const { hasOwnConcept } = await import("../src/studio/promo");
    expect(hasOwnConcept('Make a 20-second ad for justcallmoe.com. Concept: "POV: the insurance company calls you."')).toBe(true);
    expect(hasOwnConcept("Make a 15-second vertical hype edit for McCarrick Electric, like a car-meet edit but for an electrician.")).toBe(true);
    expect(hasOwnConcept(Array(200).fill("word").join(" "))).toBe(true);
    expect(hasOwnConcept("Make a 30-second vertical ad for Crown Plumbing in the style of an Alex Hormozi video sales letter.")).toBe(true);
    expect(hasOwnConcept("Make a 30-second ad for The Glam Room that tells a story like a Casey Neistat vlog.")).toBe(true);
    expect(hasOwnConcept("Make a 20-second vertical ad for Kodiak Heating & Cooling with a pain-point hook.")).toBe(true);
    expect(hasOwnConcept("Make a 15-second vertical promo for maxteriorslighting.com for Instagram Reels. Ensure all scene changes are clean.")).toBe(false);
    expect(hasOwnConcept('Make a 25-second ad for Pro Team. 0-3s HOOK: "That stain isn\'t permanent." 3-9s: three quick shots with whips.')).toBe(false);
  });
});
