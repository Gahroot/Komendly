import { describe, expect, it } from "vitest";
import { publishLabel } from "../meta-publish-status";

describe("publish status label", () => {
  const c = (campaignId: string, activation: "none" | "activating" | "active" | "failed") => ({ campaignId, activation });
  it("says Running once the campaign is switched on, not Paused", () => {
    expect(publishLabel("published", "c1", [c("c1", "active")])).toBe("Running");
    expect(publishLabel("published", "c1", [c("c1", "activating")])).toBe("Turning on");
  });
  it("still says Paused in Meta when nothing turned it on (or the turn-on failed)", () => {
    expect(publishLabel("published", "c1", [])).toBe("Paused in Meta");
    expect(publishLabel("published", "c1", [c("c1", "none")])).toBe("Paused in Meta");
    expect(publishLabel("published", "c1", [c("c1", "failed")])).toBe("Paused in Meta");
    expect(publishLabel("published", "c2", [c("c1", "active")])).toBe("Paused in Meta");
  });
  it("leaves other states alone", () => {
    expect(publishLabel("pending", "c1", [c("c1", "active")])).toBe("Publishing");
    expect(publishLabel("failed", null, [])).toBe("Failed");
  });
});
