import { isShopDomain } from "./core";
import { classifyFixturePaymentCount, FIXTURE_PAYMENT_COUNT_QUERY } from "./fixture-payment";
export { classifyFixturePaymentCount } from "./fixture-payment";

const VERSION = "2026-10";
export const INSTALLATION_QUERY = `query FollowUpPreflight {
  currentAppInstallation { accessScopes { handle } }
  shop { plan { partnerDevelopment } }
}`;

interface InstallationResponse {
  errors?: unknown[];
  data?: {
    currentAppInstallation?: { accessScopes?: Array<{ handle?: string }> };
    shop?: { plan?: { partnerDevelopment?: boolean } };
  };
}

export const FIXTURE_ORDER_QUERY = `query OzzyPilotFixture {
  orders(first: 2, query: "tag:ozzy-followup-test") {
    nodes { test displayFinancialStatus }
  }
}`;

export type FixtureOrderStatus = "ready" | "access_denied" | "missing" | "unexpected_fixture" | "unavailable";

/** The CLI and token-backed probe report only capability, never buyer data or provider error text. */
export function classifyFixtureOrder(payload: unknown): FixtureOrderStatus {
  if (!payload || typeof payload !== "object") return "unavailable";
  const body = payload as { errors?: Array<{ extensions?: { code?: string } }>; data?: { orders?: { nodes?: Array<{ test?: boolean; displayFinancialStatus?: string } | null> } } };
  if (body.errors?.length) return body.errors.some((error) => error?.extensions?.code === "ACCESS_DENIED") ? "access_denied" : "unavailable";
  const rows = body.data?.orders?.nodes;
  if (!Array.isArray(rows)) return "unavailable";
  if (!rows.length) return "missing";
  return rows.length === 1 && rows[0]?.test === true && rows[0]?.displayFinancialStatus === "PAID" ? "ready" : "unexpected_fixture";
}

async function readShopify(shop: string, token: string, query: string, fetchFn: typeof fetch): Promise<Response> {
  if (!isShopDomain(shop)) throw new Error("Expected a canonical <store>.myshopify.com domain.");
  if (!token.trim()) throw new Error("An authorized Shopify Admin access token is required.");
  const response = await fetchFn(`https://${shop}/admin/api/${VERSION}/graphql.json`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token },
    body: JSON.stringify({ query }),
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Shopify preflight failed (HTTP ${response.status}).`);
  return response;
}

/** Inspects the token's own installation. Does not read buyers, send messages or mutate the shop. */
export async function inspectShopifyInstallation(shop: string, token: string, fetchFn: typeof fetch = fetch) {
  const response = await readShopify(shop, token, INSTALLATION_QUERY, fetchFn);
  const payload = await response.json() as InstallationResponse;
  const accessScopes = payload.data?.currentAppInstallation?.accessScopes;
  const developmentStore = payload.data?.shop?.plan?.partnerDevelopment;
  if (payload.errors?.length || !Array.isArray(accessScopes) || typeof developmentStore !== "boolean") {
    throw new Error("Shopify did not confirm the installation's scope and store status.");
  }
  const scopes = [...new Set(accessScopes.map(({ handle }) => handle).filter((handle): handle is string => typeof handle === "string" && /^[a-z_]+$/.test(handle)))].sort();
  return {
    developmentStore,
    scopes,
    hasOrderScope: scopes.includes("read_orders") || scopes.includes("write_orders"),
    // Scopes are not evidence of protected field access, webhook registration, or a safe delivery path.
    providerJourneyVerified: false as const,
  };
}

/** Test only: fail closed outside a development store and never read untagged orders. */
export async function inspectPilotFixtureOrder(shop: string, token: string, fetchFn: typeof fetch = fetch) {
  const installation = await inspectShopifyInstallation(shop, token, fetchFn);
  if (!installation.developmentStore) return { ...installation, fixture: "not_development" as const };
  if (!installation.hasOrderScope) return { ...installation, fixture: "scope_missing" as const };
  const response = await readShopify(shop, token, FIXTURE_ORDER_QUERY, fetchFn);
  const fixture = classifyFixtureOrder(await response.json());
  if (fixture !== "access_denied") return { ...installation, fixture };
  const counts = await readShopify(shop, token, FIXTURE_PAYMENT_COUNT_QUERY, fetchFn);
  return { ...installation, fixture, aggregateEvidence: classifyFixturePaymentCount(await counts.json()) };
}
