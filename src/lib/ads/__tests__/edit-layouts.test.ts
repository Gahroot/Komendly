import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EDIT_LAYOUTS, ENGINE_IMAGE_TEMPLATE_IDS, ENGINE_TEMPLATE_IDS, HIDDEN_LAYOUT_IDS, currentLayoutId, isEditLayoutId, layoutName } from "../edit-layouts";

const engineSource = readFileSync(path.resolve(__dirname, "../../../../engine/src/render/static/layout.ts"), "utf8");
/** The string literals inside `export const <name> = [ ... ]`. */
function engineList(name: string): string[] {
  const m = new RegExp(`export const ${name}\\s*=\\s*\\[([\\s\\S]*?)\\]`).exec(engineSource);
  if (!m) throw new Error(`engine layout.ts no longer exports ${name}: update the editor's layout list and this test`);
  return [...m[1]!.replace(/\/\/.*$/gm, "").matchAll(/"([a-z_]+)"/g)].map((x) => x[1]!);
}

describe("editor layout list vs the engine registry", () => {
  it("TEMPLATE_IDS has not drifted (same ids, same order)", () => {
    expect([...ENGINE_TEMPLATE_IDS]).toEqual(engineList("TEMPLATE_IDS"));
  });
  it("IMAGE_TEMPLATE_IDS has not drifted", () => {
    expect([...ENGINE_IMAGE_TEMPLATE_IDS]).toEqual(engineList("IMAGE_TEMPLATE_IDS"));
  });
  it("every engine id is either offered with a friendly name or deliberately hidden", () => {
    const offered = EDIT_LAYOUTS.map((l) => l.id);
    expect([...offered, ...HIDDEN_LAYOUT_IDS].sort()).toEqual([...engineList("TEMPLATE_IDS")].sort());
    for (const l of EDIT_LAYOUTS) expect(l.name).toMatch(/^[A-Z][A-Za-z ]+$/);
    expect(new Set(EDIT_LAYOUTS.map((l) => l.name)).size).toBe(EDIT_LAYOUTS.length);
  });
  it("hidden ids really are folded into quote_thought by the engine", () => {
    for (const id of HIDDEN_LAYOUT_IDS) expect(engineSource).toMatch(new RegExp(`key === "${id}"`));
  });
});

describe("layout helpers", () => {
  it("photo flag matches the image templates", () => {
    expect(EDIT_LAYOUTS.filter((l) => l.photo).map((l) => l.id).sort()).toEqual([...ENGINE_IMAGE_TEMPLATE_IDS].sort());
  });
  it("currentLayoutId prefers what was rendered, then an exact spec id, else null", () => {
    expect(currentLayoutId({ render: { template: "stat_card" }, spec: { visual: { layout: "minimal_type" } } })).toBe("stat_card");
    expect(currentLayoutId({ spec: { visual: { layout: "Photo Split" } } })).toBe("photo_split");
    expect(currentLayoutId({ spec: { visual: { layout: "chat_moment" } } })).toBe("quote_thought");
    expect(currentLayoutId({ spec: { visual: { layout: "split screen thing" } } })).toBeNull();
    expect(currentLayoutId(null)).toBeNull();
  });
  it("layoutName is plain for known, hidden and unknown ids", () => {
    expect(layoutName("stat_card")).toBe("Big number");
    expect(layoutName("notification")).toBe("Big quote");
    expect(layoutName("weird_new_one")).toBe("Weird new one");
    expect(isEditLayoutId("stat_card")).toBe(true);
    expect(isEditLayoutId("nope")).toBe(false);
  });
});
