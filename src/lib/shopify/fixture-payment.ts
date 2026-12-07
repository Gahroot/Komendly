// Read-only evidence for one synthetic fixture in the explicitly named pilot store.
export const PILOT_SHOP = "komendly-test-store.myshopify.com";
export const PILOT_FIXTURE_ID = "ozzy-followup-test-20261205";
export const PILOT_API_VERSION = "2026-10";

export function isPilotShop(shop?: { shopDomain: string; scopes: string | null } | null) {
  return shop?.shopDomain === PILOT_SHOP && (shop.scopes ?? "").split(/[, ]+/).includes("read_orders");
}

export const FIXTURE_PAYMENT_COUNT_QUERY = `query OzzyPilotFixturePayment {
  shop { plan { partnerDevelopment } }
  tagged: ordersCount(query: "tag:ozzy-followup-test AND source_identifier:${PILOT_FIXTURE_ID}") { count precision }
  paidTest: ordersCount(query: "tag:ozzy-followup-test AND source_identifier:${PILOT_FIXTURE_ID} AND test:true AND financial_status:paid") { count precision }
  notTest: ordersCount(query: "tag:ozzy-followup-test AND source_identifier:${PILOT_FIXTURE_ID} AND test:false") { count precision }
}`;

type ShopifyCount = { count?: number; precision?: string };

/** Aggregate evidence only. This cannot identify an order or be used for live attribution or dispatch. */
export function classifyFixturePaymentCount(payload: unknown): "paid_test_count_confirmed" | "unverified" {
  if (!payload || typeof payload !== "object") return "unverified";
  const { data, errors } = payload as { errors?: unknown[]; data?: { shop?: { plan?: { partnerDevelopment?: boolean } }; tagged?: ShopifyCount; paidTest?: ShopifyCount; notTest?: ShopifyCount } };
  if (errors?.length || data?.shop?.plan?.partnerDevelopment !== true) return "unverified";
  const exact = (result: ShopifyCount | undefined, count: number) => result?.count === count && result.precision === "EXACT";
  return exact(data.tagged, 1) && exact(data.paidTest, 1) && exact(data.notTest, 0) ? "paid_test_count_confirmed" : "unverified";
}

