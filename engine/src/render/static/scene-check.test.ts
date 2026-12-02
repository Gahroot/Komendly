// Generated scenes: no copy/layout instructions in the prompt, readable text rejected, one regeneration, then fallback.
import { describe, expect, it } from "vitest";
import type { AdSpec } from "../../../../src/lib/ads/contracts";
import { buildPalette } from "./color";
import { buildImageryPrompt, generatedVisual } from "./index";
import { judgeScene, sceneSubject } from "./scene-check";

const spec = (concept: string, imageryPrompt?: string): AdSpec => ({
  index: 0, kind: "static", awareness: "problem_aware", angle: "Shop owners want testimonial videos on a budget", hook: "h", headline: "I need testimonial videos", cta: "View the Launch Kit",
  claims: [], visual: { concept, assetKeys: [], layout: "problem_scene", generateImagery: true, ...(imageryPrompt ? { imageryPrompt } : {}) },
}) as AdSpec;
const usage = { costMicros: 1, latencyMs: 1 };
const provider = (reads: unknown[], prompts: string[] = []) => {
  let n = 0;
  return {
    name: "codex",
    image: async (r: { prompt: string }) => { prompts.push(r.prompt); return { png: Buffer.from(`png${prompts.length}`), width: 1, height: 1, usage }; },
    text: async () => ({ text: "", json: reads[Math.min(n++, reads.length - 1)], usage }),
    health: async () => ({ ok: true }),
  } as never;
};
const clean = { readableText: [], hasUi: false, hasLogo: false };
const texty = { readableText: ["Launch Kit $149", "Get started"], hasUi: false, hasLogo: false };

describe("scene prompt", () => {
  it("keeps only the picture sentences of the brief (komendly 2 Dec concept)", () => {
    const s = sceneSubject(spec("A small shop counter at golden hour with a phone on a tripod. Set the private thought in large cream type above the supplied product artwork. Add the Launch Kit price in yellow. || Retry: the previous picture was rejected"));
    expect(s).toBe("A small shop counter at golden hour with a phone on a tripod.");
    expect(sceneSubject(spec("Add the $97 price and a plain-text CTA."))).toMatch(/^a real everyday scene/);
    const p = buildImageryPrompt(spec("Use the headline over the artwork."), buildPalette([]));
    expect(p).not.toMatch(/headline over|artwork/);
    expect(p).toMatch(/NO text, letters, numbers, prices/);
  });
  it("any readable text, UI or logo rejects a scene", () => {
    expect(judgeScene(clean).ok).toBe(true);
    expect(judgeScene(texty).reasons[0]).toContain("Launch Kit $149");
    expect(judgeScene({ ...clean, hasUi: true }).ok).toBe(false);
    expect(judgeScene({ ...clean, hasLogo: true }).ok).toBe(false);
  });
});

describe("generatedVisual with the scene check", () => {
  const palette = buildPalette([]);
  it("regenerates once when the scene has text, and uses the clean second image", async () => {
    const prompts: string[] = [];
    const r = await generatedVisual(provider([texty, clean], prompts), spec("A shop counter at dusk."), palette, ["4:5"], []);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("rejected for readable text");
    expect(r.generated?.uri).toBe(`data:image/png;base64,${Buffer.from("png2").toString("base64")}`);
  });
  it("drops the scene after a second rejection (the ad falls back without it)", async () => {
    const prompts: string[] = [];
    const r = await generatedVisual(provider([texty, texty], prompts), spec("A shop counter at dusk."), palette, ["4:5"], []);
    expect(prompts).toHaveLength(2);
    expect(r.generated).toBeNull();
    expect(r.imageError).toMatch(/^scene rejected: readable text/);
  });
});
