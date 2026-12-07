import { describe, expect, it } from "vitest";
import { delayLabel, draftMessage, productFromUrl } from "../../../app/ads/app/follow-up/preview-copy";

describe("follow-up quick start", () => {
  it("suggests an offer and ready-to-review message from one product URL", () => {
    const product = productFromUrl("merchant.example/products/soft-hand-soap#reviews");
    expect(product).toEqual({ url: "https://merchant.example/products/soft-hand-soap", name: "Soft hand soap" });
    expect(draftMessage("conversion", product!.name, product!.url)).toContain(product!.url);
    expect(draftMessage("repeat_sale", product!.name, product!.url)).toContain("Running low on Soft hand soap?");
  });
  it("rejects malformed, credentialed and non-web URLs", () => {
    for (const value of ["not a link", "javascript:alert(1)", "https://user:pass@merchant.example", "https://merchant.example/%E0%A4%A"]) expect(productFromUrl(value)).toBeNull();
  });
  it("describes timing in plain language and stays within message limits", () => {
    expect([delayLabel(1), delayLabel(12), delayLabel(24), delayLabel(720)]).toEqual(["1 hour", "12 hours", "1 day", "30 days"]);
    expect(draftMessage("conversion", "Soap", "https://example.com/" + "x".repeat(900)).length).toBeLessThanOrEqual(600);
  });
});
