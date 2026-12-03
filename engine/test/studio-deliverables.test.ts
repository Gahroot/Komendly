import { describe, expect, it } from "vitest";
import { MAX_DELIVERABLES, parseDeliverables, selectDeliverables } from "../src/studio/project";
import { renderAttachments } from "../../src/lib/studio/contracts";

const abManifest = JSON.stringify({
  videos: [
    { label: "A - 9:16", composition: "ad-a/9x16", ratio: "9:16" },
    { label: "A - 16:9", composition: "./ad-a/16x9/index.html", ratio: "16:9" },
    { label: "B - 9:16", composition: "ad-b/9x16/", ratio: "9:16" },
    { label: "B - 16:9", composition: "ad-b/16x9", ratio: "16:9" },
  ],
});

describe("parseDeliverables", () => {
  it("reads an A/B x 9:16/16:9 manifest into four labelled compositions", () => {
    expect(parseDeliverables(abManifest)).toEqual([
      { label: "A - 9:16", composition: "ad-a/9x16", ratio: "9:16" },
      { label: "A - 16:9", composition: "ad-a/16x9", ratio: "16:9" },
      { label: "B - 9:16", composition: "ad-b/9x16", ratio: "9:16" },
      { label: "B - 16:9", composition: "ad-b/16x9", ratio: "16:9" },
    ]);
  });

  it("accepts a bare array and the deliverables key, files for footage-only cuts, and default labels", () => {
    expect(parseDeliverables(JSON.stringify([{ file: "renders/a.mp4", ratio: "9:16" }, { composition: "promo" }]))).toEqual([
      { label: "a.mp4 - 9:16", file: "renders/a.mp4", ratio: "9:16" },
      { label: "promo", composition: "promo" },
    ]);
    expect(parseDeliverables(JSON.stringify({ deliverables: [{ label: "Square", composition: "sq", ratio: "2:1" }] }))).toEqual([{ label: "Square", composition: "sq" }]);
  });

  it("skips unsafe paths, engine folders, non-videos, duplicates and junk; never throws", () => {
    const raw = JSON.stringify([
      { label: "x", composition: "../outside" },
      { label: "x", composition: "/etc" },
      { label: "x", composition: "uploads/clip" },
      { label: "x", composition: "a/../../b" },
      { label: "x", file: "notes.txt" },
      { label: "ok", composition: "ad-a/9x16" },
      { label: "dup", composition: "ad-a/9x16/" },
      "nonsense",
      null,
    ]);
    expect(parseDeliverables(raw)).toEqual([{ label: "ok", composition: "ad-a/9x16" }]);
    expect(parseDeliverables("{not json")).toEqual([]);
    expect(parseDeliverables(JSON.stringify({ other: 1 }))).toEqual([]);
  });

  it(`caps at ${MAX_DELIVERABLES} videos and trims labels`, () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ label: `  V${i}   ${"x".repeat(60)}`, composition: `v${i}` }));
    const got = parseDeliverables(JSON.stringify(many));
    expect(got).toHaveLength(MAX_DELIVERABLES);
    expect(got[0]?.label).toBe(`V0 ${"x".repeat(37)}`);
  });
});

describe("selectDeliverables", () => {
  const list = parseDeliverables(abManifest);
  const none = () => false;
  it("delivers every declared video when the manifest was written this turn", () => {
    expect(selectDeliverables(list, { manifestFresh: true, rerender: false, changed: none }).map((d) => d.label)).toEqual(["A - 9:16", "A - 16:9", "B - 9:16", "B - 16:9"]);
  });
  it("re-renders every declared video after a failed render", () => {
    expect(selectDeliverables(list, { manifestFresh: false, rerender: true, changed: none })).toHaveLength(4);
  });
  it("an older manifest only delivers the compositions changed this turn", () => {
    expect(selectDeliverables(list, { manifestFresh: false, rerender: false, changed: (d) => d.composition?.startsWith("ad-b/") === true }).map((d) => d.label)).toEqual(["B - 9:16", "B - 16:9"]);
  });
  it("nothing declared or changed = the single-video delivery", () => {
    expect(selectDeliverables([], { manifestFresh: true, rerender: false, changed: none })).toEqual([]);
    expect(selectDeliverables(list, { manifestFresh: false, rerender: false, changed: none })).toEqual([]);
  });
});

describe("renderAttachments (StudioMessage.attachments)", () => {
  it("reads labelled and plain render entries, skips questions and junk", () => {
    expect(renderAttachments([{ renderId: "r1", label: "A - 9:16" }, { renderId: "r2" }, { question: { q: 1 } }, { renderId: "" }, "x"])).toEqual([{ renderId: "r1", label: "A - 9:16" }, { renderId: "r2" }]);
    expect(renderAttachments(null)).toEqual([]);
  });
});
