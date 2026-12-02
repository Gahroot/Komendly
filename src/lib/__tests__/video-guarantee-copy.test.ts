import { describe, expect, it } from "vitest";
import { GUARANTEE, RERENDER_PROMISE } from "../first-video-offer";

// The old video product's one promise must match the ads rules: a 30-day refund, never "unlimited".
describe("video Launch Kit guarantee line", () => {
  it("is the 30-day refund and never says unlimited or 14 days", () => {
    expect(GUARANTEE).toMatch(/30 days/);
    expect(GUARANTEE).not.toMatch(/unlimited|14 days|14-day/i);
    expect(RERENDER_PROMISE).toBe(GUARANTEE);
  });
});
