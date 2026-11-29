import { describe, expect, it } from "vitest";
import { selfServeBlock } from "../start-blocks";

describe("selfServeBlock", () => {
  it("sends a disposable email to the change-email form instead of an endless Try again", () => {
    expect(selfServeBlock({ code: "disposable_email" })).toBe("change_email");
  });
  it("offers email confirmation only for the soft network block", () => {
    expect(selfServeBlock({ code: "ip_used", data: { unlock: "verify_email" } })).toBe("verify_email");
    expect(selfServeBlock({ code: "ip_used", data: {} })).toBeNull();
    expect(selfServeBlock({ code: "domain_used" })).toBeNull();
    expect(selfServeBlock(null)).toBeNull();
  });
});
