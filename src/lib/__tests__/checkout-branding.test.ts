import { describe, expect, it } from "vitest";
import { komendlyCheckoutText } from "../checkout-branding";

describe("checkout branding", () => {
  it("brands every Stripe checkout as Komendly with the Ozzy mark", () => {
    const b = komendlyCheckoutText("plan");
    expect(b.branding_settings.display_name).toBe("Komendly");
    expect(b.branding_settings.logo.url).toMatch(/\/brand\/komendly-mark-512\.png$/);
    expect(b.custom_text.submit.message).toMatch(/^Komendly: Ozzy/);
    expect(b.custom_text.submit.message.length).toBeLessThanOrEqual(1200);
    expect(komendlyCheckoutText("pack").custom_text.submit.message).toMatch(/never expire/);
  });
});

describe("launch offer terms in Stripe", () => {
  it("puts the plain price line first, guarantee kept", async () => {
    const { launchOfferTerms } = await import("../ads/plan-checkout");
    const { LAUNCH_QUARTER, ADS_GUARANTEE } = await import("../ads/billing-config");
    const m = komendlyCheckoutText("founding", { terms: launchOfferTerms(LAUNCH_QUARTER) }).custom_text.submit.message;
    expect(m).toMatch(/^\$97 today, then \$197\/month/);
    expect(m).toContain(ADS_GUARANTEE);
    expect(m.length).toBeLessThanOrEqual(1200);
    expect(komendlyCheckoutText("founding").custom_text.submit.message).not.toMatch(/today, then/);
  });
});
