import { describe, expect, it } from "vitest";
import { pinFieldOf } from "../../jobs/edit";
import { goldenCtx } from "./golden-ctx";
import { fieldOf, renderTemplateHtml } from "./templates";

describe("an edit re-render keeps the background family the ad was delivered with", () => {
  it("pinFieldOf reads visualBrief.render.field (accent|dark|page only)", () => {
    expect(pinFieldOf({ render: { field: "dark" } })).toEqual({ pinField: "dark" });
    expect(pinFieldOf({ render: { field: "page" } })).toEqual({ pinField: "page" });
    expect(pinFieldOf({ render: { field: "photo" } })).toEqual({});
    expect(pinFieldOf(null)).toEqual({});
    expect(pinFieldOf({ render: {} })).toEqual({});
  });
  it("the same family is produced whatever the set-variety rotation says", () => {
    for (const id of ["quote_thought", "pain_list", "testimonial", "ui_card", "stat_card"] as const) {
      for (const fam of ["accent", "dark", "page"] as const) {
        for (const full of [[], ["accent"], ["dark"], ["accent", "dark"], ["accent", "dark", "page"]]) {
          for (const variant of [0, 1, 2, 3]) {
            const ctx = { ...goldenCtx(id, "4:5", variant), fullFields: full, pinField: fam };
            expect(fieldOf(ctx), `${id} ${fam} ${full.join("+")} v${variant}`).toBe(fam);
          }
        }
      }
    }
  });
  it("a customer theme wins over the pinned family; no pin changes nothing", () => {
    const base = goldenCtx("quote_thought", "4:5", 0);
    expect(fieldOf({ ...base, pinField: "dark", theme: "accent" })).toBe("accent");
    expect(renderTemplateHtml({ ...base })).toBe(renderTemplateHtml({ ...base, pinField: undefined }));
  });
});
