import { describe, expect, it, vi } from "vitest";
import { successOwnsMail } from "./owns";

describe("successOwnsMail (drip suppression gate)", () => {
  const db = (enabled: boolean) => ({ adsFeatureFlag: { findUnique: vi.fn().mockResolvedValue({ key: "subscriber_success", enabled }) } });
  it("never while dry (default), so today's drips are unchanged", async () => {
    const d = db(true);
    expect(await successOwnsMail(d as never, {})).toBe(false);
    expect(await successOwnsMail(d as never, { SUBSCRIBER_SUCCESS_DRY: "1" })).toBe(false);
    expect(d.adsFeatureFlag.findUnique).not.toHaveBeenCalled();
  });
  it("only when live AND the flag is on", async () => {
    expect(await successOwnsMail(db(true) as never, { SUBSCRIBER_SUCCESS_DRY: "0" })).toBe(true);
    expect(await successOwnsMail(db(false) as never, { SUBSCRIBER_SUCCESS_DRY: "0" })).toBe(false);
    expect(await successOwnsMail({ adsFeatureFlag: { findUnique: vi.fn().mockRejectedValue(new Error("x")) } } as never, { SUBSCRIBER_SUCCESS_DRY: "0" })).toBe(false);
  });
});
