import { describe, expect, it } from "vitest";
import { isScannerDwell } from "@/lib/ads/outbound/server";
import { parseViewBeacon } from "../gifts";

describe("parseViewBeacon (gift page view beacon body)", () => {
  it("is human only when the page says a person interacted", () => {
    expect(parseViewBeacon({ interacted: true, signal: "input" })).toEqual({ human: true, signal: "input" });
    expect(parseViewBeacon({ interacted: true, signal: "dwell" })).toEqual({ human: true, signal: "dwell" });
    expect(parseViewBeacon({ interacted: true })).toEqual({ human: true, signal: null });
  });
  it("is not human for an old cached page, an empty body or a direct POST", () => {
    for (const b of [null, undefined, "", "yes", 1, [], {}, { interacted: false }, { interacted: "true" }, { interacted: 1 }, { signal: "input" }]) {
      expect(parseViewBeacon(b)).toEqual({ human: false, signal: null });
    }
  });
  it("drops an unknown signal label", () => {
    expect(parseViewBeacon({ interacted: true, signal: "<script>" })).toEqual({ human: true, signal: null });
  });
});

describe("mail scanners that sit on the page", () => {
  const sent = new Date("2026-12-26T14:00:00Z");
  const after = (s: number) => new Date(sent.getTime() + s * 1000);
  it("dwell alone inside a minute of the send is a scanner; later, or with a touch, it is a person", () => {
    expect(isScannerDwell("dwell", sent, after(18))).toBe(true);
    expect(isScannerDwell("dwell", sent, after(59))).toBe(true);
    expect(isScannerDwell("dwell", sent, after(60))).toBe(false);
    expect(isScannerDwell("input", sent, after(18))).toBe(false);
    expect(isScannerDwell("dwell", null, after(18))).toBe(false);
  });
});
