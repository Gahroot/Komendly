import { describe, expect, it } from "vitest";
import { BFCM_ENDS_AT } from "@/lib/ads/bfcm";
import { blackFridayMetadata } from "../metadata";

describe("blackFridayMetadata", () => {
  it("says Cyber Week only while the offer runs", () => {
    const during = blackFridayMetadata(new Date(BFCM_ENDS_AT.getTime() - 1000));
    expect(during.title).toBe("Cyber Week: 10 free ads from your website");
    const after = blackFridayMetadata(new Date(BFCM_ENDS_AT.getTime() + 1000));
    expect(after.title).toBe("10 free ads from your website");
    expect(String(after.description)).not.toMatch(/Cyber Week|Friday/);
    expect(after.robots).toEqual({ index: false, follow: true });
    expect(String(during.title)).not.toContain("| Komendly");
  });
});
