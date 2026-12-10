// Read-only Shopify Admin GraphQL adapter for live Ozzy follow-up (pure TS; engine COPYs it). Scopes:
// read_orders, read_customers (+ protected customer data: Email). Contact details are returned only by fresh*()
// for the send path and are never stored in history.
import { followUpActionFrom, komendlyAdFrom } from "../ads/attribution";
import type { CheckoutRecord, FreshRecord, OrderRecord } from "../follow-up/live";

export const FOLLOW_UP_API_VERSION = "2026-10";
export const FOLLOW_UP_SCOPES = ["read_orders", "read_customers"] as const;
type Fetch = typeof fetch;
export class ShopifySourceError extends Error {
  constructor(public step: "token" | "checkouts" | "orders" | "store", message: string, public permanent = false) { super(message); }
}

const tokens = new Map<string, { token: string; until: number }>();
/** Client-credentials grant (Dev Dashboard app installed on a store in the same org). Cached until 5 min before expiry. */
export async function clientCredentialsToken(shop: string, env: Record<string, string | undefined>, f: Fetch = fetch, now = Date.now()): Promise<string> {
  const id = env.FOLLOW_UP_SHOPIFY_CLIENT_ID?.trim(); const secret = env.FOLLOW_UP_SHOPIFY_CLIENT_SECRET?.trim();
  if (!id || !secret) throw new ShopifySourceError("token", "Shopify connection isn't configured.", true);
  const hit = tokens.get(shop);
  if (hit && hit.until > now) return hit.token;
  const res = await f(`https://${shop}/admin/oauth/access_token`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret }), signal: AbortSignal.timeout(10_000), redirect: "error" });
  const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number; scope?: string } | null;
  if (!res.ok || !body?.access_token) throw new ShopifySourceError("token", `Shopify refused access (${res.status}).`, res.status === 400 || res.status === 401 || res.status === 403);
  const scopes = (body.scope ?? "").split(",");
  const missing = FOLLOW_UP_SCOPES.filter((s) => !scopes.includes(s));
  if (missing.length) throw new ShopifySourceError("token", `Shopify permission missing: ${missing.join(", ")}.`, true);
  tokens.set(shop, { token: body.access_token, until: now + Math.max(60, (body.expires_in ?? 3600) - 300) * 1000 });
  return body.access_token;
}
export function forgetToken(shop: string) { tokens.delete(shop); }

export interface ShopifyClient { query<T>(step: ShopifySourceError["step"], query: string, variables?: Record<string, unknown>): Promise<T> }
export function shopifyClient(shop: string, token: string, f: Fetch = fetch): ShopifyClient {
  return {
    async query<T>(step: ShopifySourceError["step"], query: string, variables?: Record<string, unknown>) {
      const res = await f(`https://${shop}/admin/api/${FOLLOW_UP_API_VERSION}/graphql.json`, { method: "POST",
        headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": token }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(15_000), redirect: "error" });
      if (res.status === 401 || res.status === 403) { forgetToken(shop); throw new ShopifySourceError(step, "Shopify access was revoked.", true); }
      const body = (await res.json().catch(() => null)) as { data?: T; errors?: { message?: string; extensions?: { code?: string } }[] } | null;
      if (!res.ok || !body) throw new ShopifySourceError(step, `Shopify ${step} read failed (${res.status}).`);
      if (body.errors?.length) {
        const denied = body.errors.some((e) => e.extensions?.code === "ACCESS_DENIED");
        throw new ShopifySourceError(step, denied ? `Shopify denied ${step} access.` : `Shopify ${step} query error.`, denied);
      }
      if (!body.data) throw new ShopifySourceError(step, `Shopify ${step} returned no data.`);
      return body.data;
    },
  };
}

const minor = (amount: unknown) => { const n = Number(amount); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null; };
type Money = { shopMoney?: { amount?: string; currencyCode?: string } } | null;
const handlesOf = (items: { nodes?: { product?: { handle?: string } | null }[] } | null | undefined) =>
  [...new Set((items?.nodes ?? []).map((n) => n.product?.handle?.toLowerCase()).filter((x): x is string => Boolean(x)))];
const ts = (s: unknown) => { const t = typeof s === "string" ? Date.parse(s) : NaN; return Number.isFinite(t) ? t : null; };

const CHECKOUTS = `query FuCheckouts($q: String!) { abandonedCheckouts(first: 50, reverse: true, query: $q) { nodes {
  id createdAt completedAt abandonedCheckoutUrl totalPriceSet { shopMoney { amount currencyCode } } customer { id }
  lineItems(first: 20) { nodes { product { handle } } } } } }`;
const ORDERS = `query FuOrders($q: String!) { orders(first: 100, sortKey: CREATED_AT, reverse: true, query: $q) { nodes {
  id name createdAt test displayFinancialStatus cancelledAt customer { id }
  totalPriceSet { shopMoney { amount currencyCode } } totalRefundedSet { shopMoney { amount } }
  customerJourneySummary { firstVisit { utmParameters { source content } } lastVisit { utmParameters { source content } } }
  lineItems(first: 20) { nodes { product { handle } } } } } }`;

export async function readCheckouts(c: ShopifyClient, since: number): Promise<CheckoutRecord[]> {
  type N = { id: string; createdAt: string; completedAt: string | null; abandonedCheckoutUrl: string | null; totalPriceSet: Money; customer: { id: string } | null; lineItems: { nodes: { product: { handle: string } | null }[] } };
  const d = await c.query<{ abandonedCheckouts: { nodes: N[] } }>("checkouts", CHECKOUTS, { q: `created_at:>='${new Date(since).toISOString()}'` });
  return d.abandonedCheckouts.nodes.flatMap((n) => {
    const createdAt = ts(n.createdAt); if (createdAt === null) return [];
    const amt = minor(n.totalPriceSet?.shopMoney?.amount); const cur = n.totalPriceSet?.shopMoney?.currencyCode;
    return [{ id: n.id, createdAt, completedAt: ts(n.completedAt), customerGid: n.customer?.id ?? null, handles: handlesOf(n.lineItems),
      total: amt !== null && cur && /^[A-Z]{3}$/.test(cur) ? { amountMinor: amt, currency: cur } : null, recoverUrl: n.abandonedCheckoutUrl }];
  });
}

export async function readOrders(c: ShopifyClient, since: number): Promise<OrderRecord[]> {
  type N = { id: string; name: string; createdAt: string; test: boolean; displayFinancialStatus: string | null; cancelledAt: string | null; customer: { id: string } | null; totalPriceSet: Money; totalRefundedSet: Money; lineItems: { nodes: { product: { handle: string } | null }[] };
    customerJourneySummary?: { firstVisit?: { utmParameters?: { source?: string | null; content?: string | null } | null } | null; lastVisit?: { utmParameters?: { source?: string | null; content?: string | null } | null } | null } | null };
  const d = await c.query<{ orders: { nodes: N[] } }>("orders", ORDERS, { q: `created_at:>='${new Date(since).toISOString()}'` });
  return d.orders.nodes.flatMap((n) => {
    const createdAt = ts(n.createdAt); const amt = minor(n.totalPriceSet?.shopMoney?.amount); const cur = n.totalPriceSet?.shopMoney?.currencyCode;
    if (createdAt === null || amt === null || !cur || !/^[A-Z]{3}$/.test(cur)) return [];
    return [{ id: n.id, name: n.name, createdAt, test: n.test === true, financial: n.displayFinancialStatus ?? "UNKNOWN", cancelled: Boolean(n.cancelledAt),
      customerGid: n.customer?.id ?? null, handles: handlesOf(n.lineItems), total: { amountMinor: amt, currency: cur }, refundedMinor: minor(n.totalRefundedSet?.shopMoney?.amount) ?? 0,
      komendlyAdId: komendlyAdFrom(n.customerJourneySummary?.lastVisit?.utmParameters) ?? komendlyAdFrom(n.customerJourneySummary?.firstVisit?.utmParameters),
      followUpActionId: followUpActionFrom(n.customerJourneySummary?.lastVisit?.utmParameters) ?? followUpActionFrom(n.customerJourneySummary?.firstVisit?.utmParameters) }];
  });
}

export async function readStoreName(c: ShopifyClient): Promise<string> {
  return (await c.query<{ shop: { name: string } }>("store", "{ shop { name } }")).shop.name;
}
/** The store's IANA timezone (for quiet hours), or null when Shopify doesn't say. Never throws: a missing timezone just means the documented fallback. */
export async function readStoreTimezone(c: ShopifyClient): Promise<string | null> {
  try { return (await c.query<{ shop: { ianaTimezone?: string | null } }>("store", "{ shop { ianaTimezone } }")).shop.ianaTimezone ?? null; } catch { return null; }
}

type Email = { emailAddress?: string | null; marketingState?: FreshRecord["marketing"] } | null;
/** Conversion: current checkout state, Shopify's own abandonment email state, buyer email + marketing consent. */
export async function freshCheckout(c: ShopifyClient, checkoutGid: string): Promise<FreshRecord & { recoverUrl: string | null }> {
  const d = await c.query<{ node: { completedAt: string | null; abandonedCheckoutUrl: string | null; customer: { defaultEmailAddress: Email } | null } | null;
    abandonmentByAbandonedCheckoutId: { emailState: FreshRecord["existingEmail"]; customerHasNoOrderSinceAbandonment: boolean } | null }>("checkouts",
    `query FuFresh($id: ID!) { node(id: $id) { ... on AbandonedCheckout { completedAt abandonedCheckoutUrl customer { defaultEmailAddress { emailAddress marketingState } } } }
      abandonmentByAbandonedCheckoutId(abandonedCheckoutId: $id) { emailState customerHasNoOrderSinceAbandonment } }`, { id: checkoutGid });
  if (!d.node) return { checkoutCompleted: null, orderedSince: null, marketing: null, existingEmail: null, email: null, recoverUrl: null };
  const a = d.abandonmentByAbandonedCheckoutId;
  return { checkoutCompleted: Boolean(d.node.completedAt), orderedSince: a ? !a.customerHasNoOrderSinceAbandonment : null,
    marketing: d.node.customer?.defaultEmailAddress?.marketingState ?? null, existingEmail: a ? a.emailState : null,
    email: d.node.customer?.defaultEmailAddress?.emailAddress ?? null, recoverUrl: d.node.abandonedCheckoutUrl };
}

/** Repeat sale: buyer consent + whether they already ordered again after the source order. */
export async function freshCustomer(c: ShopifyClient, customerGid: string, after: number): Promise<FreshRecord> {
  const d = await c.query<{ node: { defaultEmailAddress: Email; orders: { nodes: { createdAt: string }[] } } | null }>("orders",
    `query FuCustomer($id: ID!) { node(id: $id) { ... on Customer { defaultEmailAddress { emailAddress marketingState } orders(first: 5, sortKey: CREATED_AT, reverse: true) { nodes { createdAt } } } } }`, { id: customerGid });
  if (!d.node) return { orderedSince: null, marketing: null, existingEmail: null, email: null };
  return { orderedSince: d.node.orders.nodes.some((o) => (ts(o.createdAt) ?? 0) > after), marketing: d.node.defaultEmailAddress?.marketingState ?? null,
    existingEmail: "UNSUPPORTED", email: d.node.defaultEmailAddress?.emailAddress ?? null };
}
