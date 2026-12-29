import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const findFirst = vi.fn();
const dbDown = { on: false };
vi.mock("@/lib/prisma", () => ({
  prisma: {
    get shopifyShop() {
      if (dbDown.on) throw new Error("db down");
      return { findFirst: (...a: unknown[]) => findFirst(...a) };
    },
  },
}));

import { SHOPIFY_PLANS_SHOWN, ShopifyPlansCard } from "@/components/shopify/plans-card";
import { BillingActionButton } from "@/app/ads/billing/_components/billing-action-button";
import { ShopifyBillingProvider } from "@/components/shopify/billing-context";
import { refuseIfShopifyBilled, shopifyBillingFor } from "../billing-mode";
import { BILLED_BY_SHOPIFY_MESSAGE, SHOPIFY_PLAN_KEYS, shopifyAdminAppUrl } from "../core";

beforeEach(() => {
  findFirst.mockReset();
  dbDown.on = false;
});

describe("Shopify-billed accounts never reach a Stripe purchase (App Store rule 1.2.1)", () => {
  it("builds the admin link to the app (with the api key) or to the apps list (without)", () => {
    expect(shopifyAdminAppUrl("acme.myshopify.com", "k123")).toBe("https://admin.shopify.com/store/acme/apps/k123");
    expect(shopifyAdminAppUrl("acme.myshopify.com")).toBe("https://admin.shopify.com/store/acme/settings/apps");
  });

  it("an installed shop makes the account Shopify-billed; the lookup ignores uninstalled shops", async () => {
    findFirst.mockResolvedValue({ shopDomain: "acme.myshopify.com" });
    const b = await shopifyBillingFor({ userId: "u1", workspaceId: "w1" });
    expect(b?.shopDomain).toBe("acme.myshopify.com");
    expect(findFirst.mock.calls[0]![0].where.uninstalledAt).toBeNull();
    expect(findFirst.mock.calls[0]![0].where.OR).toEqual([{ userId: "u1" }, { workspaceId: "w1" }]);
  });

  it("an ordinary account, or no id, means 'not Shopify-billed' (never blocks a Stripe customer)", async () => {
    findFirst.mockResolvedValue(null);
    expect(await shopifyBillingFor({ userId: "u1" })).toBeNull();
    expect(await refuseIfShopifyBilled({ userId: "u1" })).toBeNull();
    expect(await shopifyBillingFor({})).toBeNull();
  });

  it("a database error means 'not Shopify-billed' too", async () => {
    dbDown.on = true;
    expect(await shopifyBillingFor({ userId: "u1" })).toBeNull();
  });

  it("a Stripe route answers 409 billed_by_shopify with the plain message", async () => {
    findFirst.mockResolvedValue({ shopDomain: "acme.myshopify.com" });
    const res = await refuseIfShopifyBilled({ userId: "u1" });
    expect(res?.status).toBe(409);
    const body = await res!.json();
    expect(body.code).toBe("billed_by_shopify");
    expect(body.error).toBe(BILLED_BY_SHOPIFY_MESSAGE);
    expect(body.manageUrl).toContain("https://admin.shopify.com/store/acme");
  });

  it("every route that can start a Stripe payment or open the Stripe portal checks it", () => {
    const routes = [
      "src/lib/ads/ads-checkout.ts",
      "src/lib/ads/three-months-server.ts", // the $397 route asks threeMonthsOpen
      "src/app/api/ads-billing/portal/route.ts",
      "src/app/api/stripe/checkout/route.ts",
      "src/app/api/stripe/credits/route.ts",
      "src/app/api/stripe/portal/route.ts",
      "src/app/api/recovery/resume/route.ts",
      "src/app/api/winback/go/route.ts",
      "src/app/api/ads-billing/offer/route.ts",
      "src/app/api/ads-billing/editor-pass/route.ts",
    ];
    for (const r of routes) expect(readFileSync(join(process.cwd(), r), "utf8"), r).toMatch(/refuseIfShopifyBilled|shopifyBillingFor/);
    for (const r of ["src/app/api/ads-billing/checkout/route.ts", "src/app/api/ads/save/checkout/route.ts"]) expect(readFileSync(join(process.cwd(), r), "utf8"), r).toMatch(/await adsCheckout\(\s*request/);
  });

  it("the buy button becomes a link to the Shopify admin, with no Stripe action", () => {
    const html = renderToStaticMarkup(
      h(ShopifyBillingProvider, { value: { adminUrl: "https://admin.shopify.com/store/acme/apps/k123" } },
        h(BillingActionButton, { endpoint: "/api/ads-billing/checkout", body: { kind: "topup", key: "unlock_pack" }, label: "Unlock for $9" }),
        h(BillingActionButton, { endpoint: "/api/ads-billing/portal", label: "Manage subscription" })),
    );
    expect(html).toContain('href="https://admin.shopify.com/store/acme/apps/k123"');
    expect(html).toContain("Choose a plan in Shopify");
    expect(html).toContain("Manage in Shopify");
    expect(html).not.toContain("Unlock for $9");
    expect(html).not.toContain("data-pricing-plan");
  });

  it("an ordinary account still gets the normal buy button", () => {
    const html = renderToStaticMarkup(h(BillingActionButton, { endpoint: "/api/ads-billing/checkout", body: { kind: "topup", key: "unlock_pack" }, label: "Unlock for $9" }));
    expect(html).toContain("Unlock for $9");
    expect(html).not.toContain("data-shopify-billing");
  });

  it("the plans card (shown instead of the Stripe plan cards) only links to the Shopify admin, at the Shopify plan prices", () => {
    const html = renderToStaticMarkup(h(ShopifyBillingProvider, { value: { adminUrl: "https://admin.shopify.com/store/acme/apps/k123" } }, h(ShopifyPlansCard)));
    expect(html).toContain("Plans are billed by Shopify");
    expect(html).toContain('href="https://admin.shopify.com/store/acme/apps/k123"');
    expect(html).toContain("$49");
    expect(html).toContain("$197");
    expect(html).not.toContain("<button");
    expect(renderToStaticMarkup(h(ShopifyPlansCard))).toBe("");
  });

  it("the browser-side plan list matches the plans the Shopify app really sells", () => {
    expect([...SHOPIFY_PLANS_SHOWN]).toEqual([...SHOPIFY_PLAN_KEYS]);
  });

  it("no client component imports lib/shopify/core (it needs node:crypto)", () => {
    for (const f of ["src/components/shopify/plans-card.tsx", "src/components/shopify/billing-context.tsx", "src/app/ads/billing/_components/billing-action-button.tsx", "src/components/studio-chat/offer-card.tsx"]) {
      expect(readFileSync(join(process.cwd(), f), "utf8"), f).not.toMatch(/^import .*lib\/shopify\/(core|server|billing-mode)/m);
    }
  });

  it("no buy button on the pages and cards a Shopify store sees is left without the Shopify check", () => {
    const need: Record<string, RegExp> = {
      "src/components/ads/locked-pack-section.tsx": /useShopifyBilling/,
      "src/components/ads/run-screen.tsx": /useShopifyBilling/,
      "src/components/ads/edit-paywall-card.tsx": /useShopifyBilling/,
      "src/components/ads/edit-pass-option.tsx": /useShopifyBilling/,
      "src/components/studio-chat/offer-card.tsx": /useShopifyBilling/,
      "src/components/growth/refer-share.tsx": /useShopifyBilling/,
      "src/app/ads/billing/page.tsx": /shopifyBillingFor/,
      "src/app/ads/pricing/page.tsx": /shopifyBillingFor/,
      "src/app/ads/bfcm/page.tsx": /shopifyBillingFor/,
      "src/app/ads/team/page.tsx": /shopifyBillingFor/,
      "src/app/dashboard/billing/layout.tsx": /shopifyBillingFor/,
      "src/app/ads/layout.tsx": /ShopifyBillingScope/,
      "src/app/studio/layout.tsx": /ShopifyBillingScope/,
      "src/app/dashboard/layout.tsx": /ShopifyBillingScope/,
    };
    for (const [f, re] of Object.entries(need)) expect(readFileSync(join(process.cwd(), f), "utf8"), f).toMatch(re);
  });
});
