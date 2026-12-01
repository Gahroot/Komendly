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
    const m = komendlyCheckoutText("department", { terms: launchOfferTerms(LAUNCH_QUARTER) }).custom_text.submit.message;
    expect(m).toMatch(/^\$97 today, then \$197\/month/);
    expect(m).toContain(ADS_GUARANTEE);
    expect(m.length).toBeLessThanOrEqual(1200);
    expect(komendlyCheckoutText("department").custom_text.submit.message).not.toMatch(/today, then/);
  });
});

describe("checkout text per plan (Agency got the Ad Department founding text, 2026-11-30)", () => {
  it("gives Agency and Autopilot their own text, Ad Department the founding text", async () => {
    const { checkoutTextKind } = await import("../checkout-branding");
    expect(checkoutTextKind("agency", true)).toBe("agency");
    expect(checkoutTextKind("autopilot", true)).toBe("autopilot");
    expect(checkoutTextKind("ad_department", true)).toBe("department");
    expect(checkoutTextKind("starter", true)).toBe("plan");
    expect(checkoutTextKind("growth", true)).toBe("plan");
    expect(checkoutTextKind(null, false)).toBe("pack");
    const agency = komendlyCheckoutText("agency").custom_text.submit.message;
    expect(agency).toMatch(/^Ozzy Agency/);
    expect(agency).not.toMatch(/founding member|first 100 members|unlimited/i);
    expect(komendlyCheckoutText("autopilot").custom_text.submit.message).not.toMatch(/founding member/);
    // "Founding" means only the 10 Growth Autopilot spots: the do-it-yourself plan never says it.
    expect(komendlyCheckoutText("department").custom_text.submit.message).not.toMatch(/founding|first 100/i);
  });
});
