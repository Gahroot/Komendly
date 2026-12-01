import { describe, expect, it } from "vitest";
import { buildingLine, downloadableCount, isBuilding, packHeadline, showStickyDownload } from "../pack-download";
import { AWARENESS_INFO, GOAL_LABELS, ratioLabel, UNLOCK_BUTTON_LABEL } from "../run-labels";

const ad = (status: string, locked = false, files = 1) => ({ status, locked, assets: Array.from({ length: files }, () => ({})) });

describe("downloadableCount", () => {
  it("counts only ready, unlocked ads that have a file", () => {
    expect(downloadableCount([ad("ready"), ad("ready", true), ad("ready", false, 0), ad("rendering"), ad("failed")])).toBe(1);
    expect(downloadableCount([])).toBe(0);
  });
});

describe("the phone Download all bar", () => {
  it("is hidden while ads are still being made, even with some ready", () => {
    for (const status of ["extracting", "awaiting_confirm", "queued", "generating"] as const) {
      expect(isBuilding(status)).toBe(true);
      expect(showStickyDownload({ status, downloadable: 4 })).toBe(false);
    }
  });
  it("is hidden when nothing can be downloaded", () => {
    expect(showStickyDownload({ status: "completed", downloadable: 0 })).toBe(false);
  });
  it("shows for a finished pack (or a stopped run that still has ads) with something to download", () => {
    for (const status of ["completed", "partial", "failed", "canceled"] as const) expect(showStickyDownload({ status, downloadable: 1 })).toBe(true);
  });
});

describe("hero lines", () => {
  it("says how many ads are ready once done, with no clock", () => {
    expect(packHeadline({ done: true, ready: 10 })).toBe("Your 10 ads are ready");
    expect(packHeadline({ done: true, ready: 1 })).toBe("Your ad is ready");
    expect(packHeadline({ done: false, ready: 3 })).toBe("Building your ads");
    expect(buildingLine(3, 10)).toBe("3 of 10 ads ready");
    expect(buildingLine(0, 1)).toBe("0 of 1 ad ready");
    expect(buildingLine(3, 10)).not.toMatch(/target|\d:\d\d/);
  });
});

describe("plain words on the pack page", () => {
  it("awareness levels read as plain labels, not marketing jargon", () => {
    for (const info of Object.values(AWARENESS_INFO)) expect(info.label).not.toMatch(/aware/i);
    expect(AWARENESS_INFO.problem_aware.label).toBe("Names the problem");
    expect(GOAL_LABELS.auto).toBe("Let Ozzy choose");
  });
  it("sizes keep the ratio in brackets so they can be matched to the Meta guide", () => {
    expect(ratioLabel("4:5")).toBe("Feed (4:5)");
    expect(ratioLabel("1:1")).toBe("Square (1:1)");
    expect(ratioLabel("9:16")).toBe("Stories (9:16)");
    expect(ratioLabel("3:2")).toBe("3:2");
  });
  it("one label for the $9 unlock", () => {
    expect(UNLOCK_BUTTON_LABEL).toBe("Unlock for $9");
  });
});
