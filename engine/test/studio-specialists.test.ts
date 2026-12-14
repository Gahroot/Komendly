import { describe, expect, it } from "vitest";
import { SPECIALISTS, pipelineMode, playbookNote, specialistPrompt } from "../src/studio/specialists";

describe("specialist crew", () => {
  it("is off unless asked", () => {
    expect(pipelineMode({})).toBe("single");
    expect(pipelineMode({ STUDIO_PIPELINE: "specialists" })).toBe("specialists");
    expect(pipelineMode({ STUDIO_PIPELINE: "Playbook" })).toBe("playbook");
    expect(pipelineMode({ STUDIO_PIPELINE: "nonsense" })).toBe("single");
  });
  it("has six lanes in order, each with a role brief that keeps to its lane", () => {
    expect(SPECIALISTS.map((s) => s.id)).toEqual(["director", "graphics", "motion", "type", "sound", "finish"]);
    for (const s of SPECIALISTS) expect(s.brief.length).toBeGreaterThan(400);
    const motion = SPECIALISTS.find((s) => s.id === "motion")!.brief;
    expect(motion).toContain("Ensure all scene changes are clean");
    expect(SPECIALISTS.find((s) => s.id === "sound")!.brief).toContain("window.__cues");
  });
  it("puts the request first and the role after it", () => {
    const p = specialistPrompt(SPECIALISTS[0]!, { userText: "make a promo", basePrompt: "make a promo\n\n[Studio note: x]" });
    expect(p.startsWith("make a promo")).toBe(true);
    expect(p).toContain("ART DIRECTOR");
  });
  it("playbook hands all six passes to one agent", () => {
    const n = playbookNote();
    for (let i = 1; i <= 6; i++) expect(n).toContain(`PASS ${i}`);
  });
});
