// The editor pass as a small add-on line (e.g. under "your pack is unlocked"): drawn only when it is for sale AND the workspace
// cannot already edit; server-rendered markup, so the browser's own "ask the server" effect never runs here.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EditPassOption } from "../edit-pass-option";
import { checkoutReturnUrls } from "@/lib/ads/plan-checkout";
import { AD_DEPARTMENT_STACK, stackTotalUsd } from "@/lib/ads/billing-config";
import { weeklyDropEmailCopy } from "@/lib/ads/weekly-drop";

const html = (props: Partial<Parameters<typeof EditPassOption>[0]>) => renderToStaticMarkup(createElement(EditPassOption, { placement: "unlock_pack_next", ...props }));

describe("EditPassOption", () => {
  it("for sale and not editing yet: says what it is and sells it at $19", () => {
    const out = html({ passForSale: true, runId: "run1" });
    expect(out).toContain("Want to change the words or colours first?");
    expect(out).toContain("Edit any of your ads for 30 days. One payment, no subscription.");
    expect(out).toContain("Get the editor pass for $19");
  });
  it("draws nothing when it is not for sale, not told yet, or the workspace already edits", () => {
    expect(html({ passForSale: false })).toBe("");
    expect(html({})).toBe("");
    expect(html({ passForSale: true, canEdit: true })).toBe("");
  });
  it("never says unlimited and never promises a result", () => {
    expect(html({ passForSale: true }).toLowerCase()).not.toMatch(/unlimited|guarantee|more sales|more leads|results/);
  });
});

describe("where the money model puts editing", () => {
  it("the Ozzy Ad Department list includes 'Edit any ad' at a $19 stated value, without unlimited or a result claim", () => {
    const line = AD_DEPARTMENT_STACK.find((l) => l.label === "Edit any ad");
    expect(line).toMatchObject({ valueUsd: 19 });
    expect(line?.bonus).toBeUndefined(); // a priced line, not one of the three bonus pages
    expect(`${line?.label} ${line?.detail}`.toLowerCase()).not.toMatch(/unlimited|as often as you like|guarantee|results/);
    expect(stackTotalUsd()).toBe(1119);
  });
  it("buying the pass from the 'pack unlocked' card (no ad) comes back to that pack's page; from an ad it opens that ad", () => {
    const base = "https://www.komendly.com";
    const fromPack = checkoutReturnUrls({ base, kind: "topup", key: "editor_pass", editReturn: { runId: "run9", adId: "" } });
    expect(fromPack.success_url).toBe(`${base}/ads/runs/run9?checkout=success&bought=editor_pass&session_id={CHECKOUT_SESSION_ID}`);
    const fromAd = checkoutReturnUrls({ base, kind: "topup", key: "editor_pass", editReturn: { runId: "run9", adId: "ad3" } });
    expect(fromAd.success_url).toContain("&bought=editor_pass&ad=ad3&");
  });
  it("the Monday drop email tells subscribers where editing is, in the app's own words", () => {
    const c = weeklyDropEmailCopy({ firstName: "Sam", brandName: "Acme", ready: 5 });
    expect(c.paragraphs.join(" ")).toContain('tap "Edit words & colours"');
  });
});

describe("what the buyer reads on the $19 checkout", () => {
  it("the editor pass has its own text: no credits, no renewal, never 'credits land in your account'", async () => {
    const { checkoutTextKind, komendlyCheckoutText } = await import("@/lib/checkout-branding");
    expect(checkoutTextKind(null, false, "editor_pass")).toBe("editor_pass");
    expect(checkoutTextKind(null, false, "unlock_pack")).toBe("pack");
    expect(checkoutTextKind(null, false)).toBe("pack");
    const msg = komendlyCheckoutText("editor_pass").custom_text.submit.message;
    expect(msg).toContain("30 days");
    expect(msg).toContain("nothing renews");
    expect(msg.toLowerCase()).not.toMatch(/credits|unlimited|guarantee|more sales|results/);
    expect(komendlyCheckoutText("pack").custom_text.submit.message).toContain("Credits land in your account");
  });
});
