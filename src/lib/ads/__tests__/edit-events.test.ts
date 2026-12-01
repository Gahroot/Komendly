import { describe, expect, it } from "vitest";
import { EDIT_EVENT_NAMES, EDIT_EVENT_TABS, EditEventSchema } from "../edit-events";
import { EDIT_TABS } from "../edit-panel-logic";

describe("edit funnel events", () => {
  it("name the same tabs as the panel", () => {
    expect([...EDIT_EVENT_TABS]).toEqual(EDIT_TABS.map((t) => t.id));
  });
  it("accept exactly the four panel events", () => {
    expect([...EDIT_EVENT_NAMES]).toEqual(["edit_panel_opened", "edit_tab_viewed", "edit_changed", "edit_unlock_clicked"]);
    for (const event of EDIT_EVENT_NAMES) expect(EditEventSchema.safeParse({ event }).success).toBe(true);
  });
  it("reject anything else, extra keys and bad values", () => {
    expect(EditEventSchema.safeParse({ event: "paid_converted" }).success).toBe(false);
    expect(EditEventSchema.safeParse({ event: "edit_changed", adId: "x" }).success).toBe(false);
    expect(EditEventSchema.safeParse({ event: "edit_tab_viewed", tab: "colours" }).success).toBe(false);
    expect(EditEventSchema.safeParse({ event: "edit_panel_opened", source: "email" }).success).toBe(false);
  });
});
