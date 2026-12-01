import { describe, expect, it } from "vitest";
import { AdEditPatchSchema, buildEditJobPayload, describePatch, editModeOf, parseEditJobPayload } from "../edit-contract";

describe("ad edit contract", () => {
  it("accepts a real patch, rejects empty, unknown keys and bad colours", () => {
    expect(AdEditPatchSchema.safeParse({ headline: "Fresh bread daily", accent: "#1A73E8" }).success).toBe(true);
    expect(AdEditPatchSchema.safeParse({}).success).toBe(false);
    expect(AdEditPatchSchema.safeParse({ headline: "x", fontSize: 40 }).success).toBe(false);
    expect(AdEditPatchSchema.safeParse({ accent: "blue" }).success).toBe(false);
    expect(AdEditPatchSchema.safeParse({ headline: "a".repeat(91) }).success).toBe(false);
    expect(AdEditPatchSchema.safeParse({ body: null, cta: null, imageKey: null }).success).toBe(true);
  });
  it("job payload round-trips through the one builder/parser, patch or undo", () => {
    const p = buildEditJobPayload({ adId: "a1", editId: "e1", requestedBy: "u1", patch: { headline: "Hi" } });
    expect(parseEditJobPayload(JSON.parse(JSON.stringify(p)))).toEqual(p);
    const u = buildEditJobPayload({ adId: "a1", editId: "e2", requestedBy: "u1", undo: true });
    expect(parseEditJobPayload(u)).toEqual(u);
    expect(() => parseEditJobPayload({ adId: "a1" })).toThrow();
  });
  it("editModeOf: template ads are live, composed are redo, non-static none", () => {
    const spec = { headline: "x" };
    expect(editModeOf({ kind: "static", status: "ready", visualBrief: { spec, render: { path: "template" } } })).toBe("live");
    expect(editModeOf({ kind: "static", status: "ready", visualBrief: { spec, render: { path: "composed" } } })).toBe("redo");
    expect(editModeOf({ kind: "static", status: "ready", visualBrief: { spec } })).toBe("redo");
    expect(editModeOf({ kind: "static", status: "ready", visualBrief: null })).toBe("none");
    expect(editModeOf({ kind: "motion", status: "ready", visualBrief: { spec, render: { path: "template" } } })).toBe("none");
  });
  it("describePatch is plain and deterministic", () => {
    expect(describePatch({ headline: "Fresh bread", cta: null, theme: "page" })).toBe('Change headline: "Fresh bread"; remove the button text; light background.');
  });
});
