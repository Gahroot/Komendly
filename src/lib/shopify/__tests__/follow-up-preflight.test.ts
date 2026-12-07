import { describe, expect, it, vi } from "vitest";
import { classifyFixtureOrder, classifyFixturePaymentCount, inspectPilotFixtureOrder, inspectShopifyInstallation } from "../follow-up-preflight";

const shop = "fixture.myshopify.com";
const token = "fixture-token";

function reply(scopes: string[]) {
  return Response.json({ data: { currentAppInstallation: { accessScopes: scopes.map((handle) => ({ handle })) }, shop: { plan: { partnerDevelopment: true } } } });
}

describe("Shopify follow-up preflight", () => {
  it("uses a read-only installation query and reports products-only access as insufficient", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(reply(["read_products"]));
    expect(await inspectShopifyInstallation(shop, token, fetchMock)).toEqual({ developmentStore: true, scopes: ["read_products"], hasOrderScope: false, providerJourneyVerified: false });
    const [url, request] = fetchMock.mock.calls[0];
    expect(url).toBe(`https://${shop}/admin/api/2026-10/graphql.json`);
    expect(request?.redirect).toBe("error");
    expect(JSON.parse(String(request?.body)).query).toMatch(/^query FollowUpPreflight\b/);
    expect(String(request?.body)).not.toContain(token);
  });

  it("does not confuse an order grant with proof of the provider journey", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(reply(["read_products", "read_orders"]));
    expect(await inspectShopifyInstallation(shop, token, fetchMock)).toMatchObject({ hasOrderScope: true, providerJourneyVerified: false });
  });

  it("does not make requests when the domain or credentials are invalid", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    await expect(inspectShopifyInstallation(`${shop}.invalid`, token, fetchMock)).rejects.toThrow(/domain/);
    await expect(inspectShopifyInstallation(shop, "", fetchMock)).rejects.toThrow(/token/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects partially successful and unauthorized API responses without exposing response details", async () => {
    const payload = await reply(["read_orders"]).json();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ ...payload, errors: [{ message: "private error" }] })).mockResolvedValueOnce(new Response("private response", { status: 401 }));
    await expect(inspectShopifyInstallation(shop, token, fetchMock)).rejects.toThrow("Shopify did not confirm the installation's scope and store status.");
    await expect(inspectShopifyInstallation(shop, token, fetchMock)).rejects.toThrow("Shopify preflight failed (HTTP 401).");
  });
});

describe("tagged order pilot probe", () => {
  it("stops before querying orders on a non-development store or without order scope", async () => {
    const production = await reply(["read_orders"]).json();
    production.data.shop.plan.partnerDevelopment = false;
    const live = vi.fn<typeof fetch>().mockResolvedValue(Response.json(production));
    const limited = vi.fn<typeof fetch>().mockResolvedValue(reply(["read_products"]));
    await expect(inspectPilotFixtureOrder(shop, token, live)).resolves.toMatchObject({ fixture: "not_development" });
    await expect(inspectPilotFixtureOrder(shop, token, limited)).resolves.toMatchObject({ fixture: "scope_missing" });
    expect(live).toHaveBeenCalledTimes(1);
    expect(limited).toHaveBeenCalledTimes(1);
  });

  it("distinguishes a grant from protected Order access and queries only the tagged fixture", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(reply(["read_orders"]))
      .mockResolvedValueOnce(Response.json({ errors: [{ extensions: { code: "ACCESS_DENIED" } }] }))
      .mockResolvedValueOnce(Response.json({ data: { shop: { plan: { partnerDevelopment: true } }, tagged: { count: 1, precision: "EXACT" }, paidTest: { count: 1, precision: "EXACT" }, notTest: { count: 0, precision: "EXACT" } } }));
    await expect(inspectPilotFixtureOrder(shop, token, fetchMock)).resolves.toMatchObject({ hasOrderScope: true, fixture: "access_denied", aggregateEvidence: "paid_test_count_confirmed", providerJourneyVerified: false });
    const query = JSON.parse(String(fetchMock.mock.calls[1][1]?.body)).query;
    expect(query).toContain('tag:ozzy-followup-test');
    expect(query).not.toMatch(/email|customer|phone|address/i);
  });

  it("does not confirm aggregate results with ambiguous, non-test, or live-store counts", () => {
    const exact = (count: number) => ({ count, precision: "EXACT" });
    const data = { shop: { plan: { partnerDevelopment: true } }, tagged: exact(1), paidTest: exact(1), notTest: exact(0) };
    expect(classifyFixturePaymentCount({ data })).toBe("paid_test_count_confirmed");
    for (const result of [{ ...data, tagged: exact(2) }, { ...data, paidTest: { count: 1, precision: "AT_LEAST" } }, { ...data, notTest: exact(1) }, { ...data, shop: { plan: { partnerDevelopment: false } } }]) {
      expect(classifyFixturePaymentCount({ data: result })).toBe("unverified");
    }
  });

  it("requires a single paid test order; real or duplicate records never pass", () => {
    const testOrder = { test: true, displayFinancialStatus: "PAID" };
    const replyWith = (...nodes: unknown[]) => ({ data: { orders: { nodes } } });
    expect(classifyFixtureOrder(replyWith(testOrder))).toBe("ready");
    expect(classifyFixtureOrder(replyWith())).toBe("missing");
    expect(classifyFixtureOrder(replyWith({ ...testOrder, test: false }))).toBe("unexpected_fixture");
    expect(classifyFixtureOrder(replyWith(testOrder, testOrder))).toBe("unexpected_fixture");
    expect(classifyFixtureOrder(null)).toBe("unavailable");
  });
});
