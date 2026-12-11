import { describe, expect, it } from "vitest";
import type { ReferenceMoment } from "../contracts";
import { blueprintSections, similarInput } from "../research";

const base = { id: "moment", technique: "Cue change", startMs: 4050, endMs: 6600, observation: "Quieter then louder", evidence: "publisher_observation", layers: [] } as const;

describe("reference blueprint", () => {
  it("returns an independent listening timeline, checks evidence ranges and does not invent mix or packaging facts", () => {
    const sound: ReferenceMoment = { ...base, layers: [], category: "sound_design" };
    const frames = [1000, 4000, 5500, 6800, 7000].map((timestampMs) => ({ timestampMs, path: `/asset/${timestampMs}` }));
    const [section] = blueprintSections([sound], frames, "sound_and_mix");
    expect(section?.title).toBe("Sound design and mix");
    expect(section?.moments[0]?.frames.map((f) => f.timestampMs)).toEqual([4000, 5500, 6800]);
    expect(blueprintSections([sound], frames, "packaging")[0]).toMatchObject({ state: "unavailable", moments: [] });
  });
  it("constrains similar results to stable ids and a small result set", () => {
    expect(similarInput.parse({ id: "show", momentId: "beat" })).toMatchObject({ acrossNiches: false, limit: 5 });
    expect(similarInput.safeParse({ id: "show", momentId: "beat", limit: 100 }).success).toBe(false);
  });
});
