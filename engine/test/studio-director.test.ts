import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { directorPrompt, writeDirection, DIRECTOR_SYSTEM } from "../src/studio/director";
import { ownConceptBrief } from "../src/studio/promo";
import type { AIProvider } from "../src/providers/types";

describe("director brief (STUDIO_DIRECTOR=1)", () => {
  it("asks for one idea with a hook, timed scenes and sound, and numbers their photos", () => {
    expect(DIRECTOR_SYSTEM).toMatch(/HOOK/);
    expect(DIRECTOR_SYSTEM).toMatch(/Ensure all scene changes are clean\./);
    const p = directorPrompt({ userText: "Make a 15-second promo for ccp419.com", brand: { name: "Crystal Clear Pools", url: "https://www.ccp419.com/" }, photos: [{ file: "photo-1.jpg" }, { file: "flyer.png", words: true }] });
    expect(p).toContain("1=photo-1.jpg, 2=flyer.png (a graphic with words");
    expect(p).toContain("never reuse their ideas");
  });
  it("sends their photos as images and returns the brief; any failure is null", async () => {
    const project = await mkdtemp(join(tmpdir(), "dir-"));
    await mkdir(join(project, "brand", "photos"), { recursive: true });
    await writeFile(join(project, "brand", "photos", "photo-1.jpg"), await sharp({ create: { width: 800, height: 600, channels: 3, background: "#2a6" } }).jpeg().toBuffer());
    let seen = 0;
    const brief = `Make a 15-second vertical ad for Crystal Clear Pools. Concept: "The swamp to the swim." ${"word ".repeat(80)} Ensure all scene changes are clean.`;
    const ok: AIProvider = { name: "openai", text: async (r) => { seen = r.images?.length ?? 0; return { text: brief, usage: { inputTokens: 1, outputTokens: 1 } as never }; }, image: async () => { throw new Error("no"); }, health: async () => ({ ok: true }) };
    expect(await writeDirection(ok, project, { userText: "promo", brand: null, photos: [{ file: "photo-1.jpg" }] }, [])).toBe(brief);
    expect(seen).toBe(1);
    const bad: AIProvider = { ...ok, text: async () => { throw new Error("down"); } };
    expect(await writeDirection(bad, project, { userText: "promo", brand: null, photos: [] }, [])).toBeNull();
    expect(ownConceptBrief(brief)).toContain("Your director's brief");
    expect(ownConceptBrief()).toContain("They wrote the creative direction");
  });
});
