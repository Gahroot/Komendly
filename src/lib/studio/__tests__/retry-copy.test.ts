import { describe, expect, it } from "vitest";
import { canRetryStudioTurn, studioNextPrice, studioPriceLine, studioRetryLabel, studioWaitLine, bigStartPrompt, STUDIO_BIG_STARTS } from "../contracts";

describe("studio copy helpers", () => {
  it("price line is per account", () => {
    expect(studioPriceLine(studioNextPrice({ priorRenders: 0, freeVideosLeft: 1, isPaidWorkspace: false }))).toBe("This one is free.");
    expect(studioPriceLine(studioNextPrice({ priorRenders: 0, freeVideosLeft: 0, isPaidWorkspace: true }))).toContain("5 credits");
    expect(studioNextPrice({ priorRenders: 2, freeVideosLeft: 0, isPaidWorkspace: true }).free).toBe(true);
    expect(studioNextPrice({ priorRenders: 4, freeVideosLeft: 0, isPaidWorkspace: true }).credits).toBe(1);
    expect(studioNextPrice({ priorRenders: 0, freeVideosLeft: 0, isPaidWorkspace: true, autopilot: true }).free).toBe(true);
  });
  it("retry label shows the real cost", () => {
    expect(studioRetryLabel({ credits: 0, free: true })).toBe("Make it again (free)");
    expect(studioRetryLabel({ credits: 1, free: false })).toBe("Make it again (1 credit)");
  });
  it("only a motion render promises 10 to 15 minutes", () => {
    expect(studioWaitLine(true)).toContain("10 to 15 minutes");
    expect(studioWaitLine(false)).toBe("This can take a few minutes.");
  });
  it("retry allowed after a failed or stopped reply, and for a Monday video that ended with no video", () => {
    expect(canRetryStudioTurn({ replyStatus: "error", autopilot: false, renders: 0 })).toBe(true);
    expect(canRetryStudioTurn({ replyStatus: "done", autopilot: false, renders: 1 })).toBe(false);
    expect(canRetryStudioTurn({ replyStatus: "done", autopilot: true, renders: 0 })).toBe(true);
  });
  it("big starts build a request from her brand, never ask her to type a URL", () => {
    expect(STUDIO_BIG_STARTS).toHaveLength(3);
    expect(bigStartPrompt("hype", "Test Bakery")).toContain("Test Bakery");
    expect(bigStartPrompt("promo", null)).not.toContain("{site}");
  });
});
