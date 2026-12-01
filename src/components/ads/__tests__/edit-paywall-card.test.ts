// The locked-editor card sells the one-time pass ONLY when it is for sale (price id set on the server). Server-rendered markup,
// so the browser's own "ask the server" effect never runs here: undefined must behave as "not for sale".
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ signedIn: true }));
vi.mock("@/lib/ads/workspace", () => ({
  requireUser: async () => { if (!auth.signedIn) throw new Error("401"); return { id: "u1" }; },
  adsErrorResponse: () => new Response("nope", { status: 401 }),
}));

import { EditPaywallCard } from "../edit-paywall-card";
import { GET } from "@/app/api/ads-billing/editor-pass/route";

const html = (props: { passForSale?: boolean; adId?: string }) => renderToStaticMarkup(createElement(EditPaywallCard, { workspaceId: "w1", ...props }));
const BUY = "Get the editor pass for $19";

describe("EditPaywallCard", () => {
  it("for sale: both choices side by side, the plan first, then the one-time pass with the $19 and the 30 days", () => {
    const out = html({ passForSale: true, adId: "ad_1" });
    expect(out).toContain(BUY);
    expect(out).toContain("See the plans");
    expect(out).toContain("Edit any of your ads for 30 days");
    expect(out).toContain("One payment, no subscription");
    expect(out.indexOf("edit-option-plan")).toBeGreaterThan(-1);
    expect(out.indexOf("edit-option-plan")).toBeLessThan(out.indexOf("edit-option-pass"));
  });
  it("not for sale: no buy button, no price, no pass option, only the plan", () => {
    const out = html({ passForSale: false });
    expect(out).not.toContain("editor pass for");
    expect(out).not.toContain("$19");
    expect(out).not.toContain("edit-option-pass");
    expect(out).toContain("Included with any plan.");
    expect(out).toContain("See the plans");
  });
  it("not told yet (client will ask the server): nothing is sold meanwhile", () => {
    const out = html({});
    expect(out).not.toContain(BUY);
    expect(out).not.toContain("$19");
  });
  it("copy never says unlimited or promises a result", () => {
    for (const forSale of [true, false]) {
      const out = html({ passForSale: forSale }).toLowerCase();
      expect(out).not.toMatch(/unlimited|guarantee|more sales|more leads|results/);
    }
  });
});

describe("GET /api/ads-billing/editor-pass", () => {
  beforeEach(() => { auth.signedIn = true; });
  it("answers forSale from the price env, read per request", async () => {
    delete process.env.STRIPE_ADS_EDITOR_PASS_PRICE_ID;
    expect(await (await GET()).json()).toEqual({ forSale: false });
    process.env.STRIPE_ADS_EDITOR_PASS_PRICE_ID = "price_x";
    expect(await (await GET()).json()).toEqual({ forSale: true });
    delete process.env.STRIPE_ADS_EDITOR_PASS_PRICE_ID;
  });
  it("signed-out callers get the auth error, not the answer", async () => {
    auth.signedIn = false;
    expect((await GET()).status).toBe(401);
  });
});
