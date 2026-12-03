import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CONCEPT_SYSTEM, EXEMPLAR_NOTE, exemplarFor, loadExemplar, needsRework, reworkPrompt, tastePrompt } from "../src/studio/creative";
import { studioBrief, turnPrompt } from "../src/studio/brief";
import { KIT_DIR } from "../src/studio/kit-install";
import { heroComposition, restoreDeliverables } from "../src/studio/testimonial";

const ok = { score: 8, templated: false, broken: [], notes: [], requestDone: true, missed: "" };

describe("exemplar-anchored review", () => {
  it("picks the matched exemplar and ships it in the kit", async () => {
    expect(exemplarFor({ testimonial: true, width: 1080, height: 1920 })).toBe("testimonial-9x16.jpg");
    expect(exemplarFor({ testimonial: true, width: 1920, height: 1080 })).toBe("testimonial-16x9.jpg");
    expect(exemplarFor({ testimonial: false, width: 1920, height: 1080 })).toBe("promo-9x16.jpg");
    expect(exemplarFor({ testimonial: true })).toBe("testimonial-9x16.jpg");
    for (const f of ["testimonial-9x16.jpg", "testimonial-16x9.jpg", "promo-9x16.jpg"]) {
      expect(existsSync(join(KIT_DIR, "exemplars", f))).toBe(true);
      expect((await loadExemplar(f))?.length).toBeGreaterThan(10_000);
    }
    expect(await loadExemplar("nope.jpg")).toBeNull();
    expect(existsSync(join(KIT_DIR, "moves", "moves.md"))).toBe(true);
    expect(EXEMPLAR_NOTE).toContain("remove");
  });

  it("puts REMOVE first, then fixes, and fixes with what's on screen", () => {
    const t = { ...ok, score: 6, remove: ["7-14s the '$5,000 in new business' badge over the captions"], broken: ["3s hook cut off"], requestDone: false, missed: "A 16:9 missing", notes: ["make 24 the hero"] };
    const lines = reworkPrompt(t, { hard: ["2s text too small"], advisory: [] }, { concept: false, design: true }).split("\n");
    expect(lines[0]).toContain("./design.md");
    expect(lines[0]).toContain("removals first");
    expect(lines[1]).toBe("- REMOVE: 7-14s the '$5,000 in new business' badge over the captions");
    expect(lines[2]).toBe("- NOT DONE YET: A 16:9 missing");
    expect(lines[3]).toBe("- FIX: 3s hook cut off");
    expect(lines.join("\n")).toContain("with what's already on screen");
    expect(needsRework({ ...ok, remove: ["a chip"] })).toBe(true);
    expect(needsRework({ ...ok, remove: [] })).toBe(false);
  });

  it("gives the director the design and the builder the design pass", () => {
    expect(tastePrompt({ sheet: { times: [1] }, concept: null, userText: "x", design: "hero: 260px" })).toContain("./design.md, the plan to check the build against):\nhero: 260px");
    expect(turnPrompt({ userText: "x", firstTurn: true, attached: [], design: true })).toContain("./design.md");
    expect(turnPrompt({ userText: "x", firstTurn: true, attached: [], design: true, concept: true })).not.toContain("write ./design.md");
    expect(studioBrief({ brand: null, uploads: [], paid: true })).toContain("kit/moves/moves.md");
    expect(CONCEPT_SYSTEM).toContain("ONE emphasised word");
  });
});

describe("testimonial deliverables", () => {
  const all = [
    { label: "A - 9:16", composition: "ad-a/9x16", ratio: "9:16" }, { label: "A - 16:9", composition: "ad-a/16x9", ratio: "16:9" },
    { label: "B - 9:16", composition: "ad-b/9x16", ratio: "9:16" }, { label: "B - 16:9", composition: "ad-b/16x9", ratio: "16:9" },
  ];
  it("reviews the framed tall cut", () => {
    expect(heroComposition(all)).toBe("ad-b/9x16");
    expect(heroComposition(all.filter((d) => d.ratio === "16:9"))).toBe("ad-b/16x9");
    expect(heroComposition(all.slice(0, 2))).toBe("ad-a/9x16");
    expect(heroComposition([{ label: "Promo", composition: "promo" }])).toBe("promo");
    expect(heroComposition([])).toBeNull();
  });
  it("restores requested videos dropped from deliverables.json, never unrequested ones", () => {
    const shrunk = all.slice(2);
    const r = restoreDeliverables(["a", "b"], ["9:16", "16:9"], all, shrunk);
    expect(r.restored).toEqual(["A - 9:16", "A - 16:9"]);
    expect(r.list.map((d) => d.composition).sort()).toEqual(all.map((d) => d.composition).sort());
    expect(restoreDeliverables(["b"], ["9:16"], all, [all[2]!]).restored).toEqual([]);
    expect(restoreDeliverables(["a", "b"], ["9:16", "16:9"], [], shrunk).list).toEqual(shrunk);
  });
});
