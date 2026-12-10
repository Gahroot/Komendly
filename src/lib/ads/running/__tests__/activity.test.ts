import { describe, expect, it } from "vitest";
import { feedItem, feedItems, isShownKind } from "../activity";
import { clockTime, dayAndTime, dayGroup, timeAgo } from "../time";

const a = (kind: string, summary: string, outcome = "done") => ({ id: kind, kind, summary, outcome, createdAt: "2026-12-10T10:00:00.000Z" });

describe("feedItem", () => {
  it("puts You or Ozzy first and keeps the rest as the sentence", () => {
    expect(feedItem(a("owner_paused", "You paused “Spring sale”."))).toMatchObject({ actor: "You", text: "paused “Spring sale”.", icon: "pause", tone: "neutral" });
    expect(feedItem(a("ad_paused", "Ozzy paused “Spring sale” after you said OK."))).toMatchObject({ actor: "Ozzy", text: "paused “Spring sale” after you said OK." });
  });
  it("lines without an actor are Ozzy's, lower-cased after the name", () => {
    expect(feedItem(a("capped", "Paused 2 campaigns at your $150 limit."))).toMatchObject({ actor: "Ozzy", text: "paused 2 campaigns at your $150 limit.", icon: "gauge", tone: "warn" });
    expect(feedItem(a("needs_reconnect", "Facebook needs to be reconnected."))).toMatchObject({ actor: "Ozzy", text: "flagged: Facebook needs to be reconnected." });
    expect(feedItem(a("capped", "We could not stop “Spring” at your limit.", "failed"))?.text).toBe("flagged: We could not stop “Spring” at your limit, but it didn't work.");
  });
  it("a failed action says so and turns red", () => {
    const f = feedItem(a("capped", "Paused 1 campaign.", "failed"));
    expect(f?.tone).toBe("bad");
    expect(f?.text).toBe("paused 1 campaign, but it didn't work.");
  });
  it("hides the engine's bookkeeping lines", () => {
    expect(feedItem(a("metrics_read", "Read metrics."))).toBeNull();
    expect(isShownKind("focus_steered")).toBe(false);
    expect(feedItems([a("metrics_read", "x"), a("owner_resumed", "You turned “A” back on.")])).toHaveLength(1);
  });
});

describe("time", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  it("says it in plain words", () => {
    expect(timeAgo("2026-12-10T11:59:40Z", now)).toBe("just now");
    expect(timeAgo("2026-12-10T11:57:00Z", now)).toBe("3 minutes ago");
    expect(timeAgo("2026-12-10T11:00:00Z", now)).toBe("1 hour ago");
    expect(timeAgo("2026-12-10T07:00:00Z", now)).toBe("5 hours ago");
    expect(timeAgo("2026-12-09T09:00:00Z", now)).toBe("yesterday");
    expect(timeAgo("2026-12-06T09:00:00Z", now)).toBe("4 days ago");
    expect(timeAgo("2026-11-20T09:00:00Z", now)).toBe("Nov 20");
    expect(timeAgo("garbage", now)).toBe("");
  });
  it("groups by day in the reader's zone", () => {
    expect(dayGroup("2026-12-10T01:00:00Z", now, "UTC")).toBe("Today");
    expect(dayGroup("2026-12-09T23:00:00Z", now, "UTC")).toBe("Yesterday");
    expect(dayGroup("2026-12-01T23:00:00Z", now, "UTC")).toBe("Earlier");
    // 01:00 UTC on the 10th is still the 9th evening in New York
    expect(dayGroup("2026-12-10T01:00:00Z", new Date("2026-12-10T15:00:00Z"), "America/New_York")).toBe("Yesterday");
    expect(dayGroup("2026-12-10T01:00:00Z", now, "Not/AZone")).toBe("Today");
  });
  it("shows clock times", () => {
    expect(clockTime("2026-12-10T15:55:00Z", "UTC")).toBe("3:55 PM");
    expect(clockTime("2026-12-10T15:55:00Z", "America/New_York")).toBe("10:55 AM");
    expect(dayAndTime("2026-12-03T15:55:00Z", "UTC")).toBe("Dec 3, 3:55 PM");
  });
});
