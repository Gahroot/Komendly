// The sales view: four numbers about what the ads brought, over a date range. Pure and client-safe.
// Every number is what Facebook counted for the ads Komendly runs. The store's own orders are NOT readable (the Shopify app only
// has read_products), so the view says "Not connected" instead of showing a made-up store total.
import { moneyMinor } from "./limit";

export const SALES_RANGES = ["today", "yesterday", "7d", "month"] as const;
export type SalesRange = (typeof SALES_RANGES)[number];
export const SALES_RANGE_LABEL: Record<SalesRange, string> = { today: "Today", yesterday: "Yesterday", "7d": "Last 7 days", month: "This month" };
/** Meta date_preset for each range (the ad account's time zone). */
export const SALES_PRESET: Record<SalesRange, string> = { today: "today", yesterday: "yesterday", "7d": "last_7d", month: "this_month" };

export const isSalesRange = (v: unknown): v is SalesRange => typeof v === "string" && (SALES_RANGES as readonly string[]).includes(v);

export interface SalesNumbers { spentMinor: number; visits: number; orders: number; salesMinor: number }

export interface SalesTile { label: string; value: string; hint?: string }

/** Always these four, in this order. A tile Facebook couldn't count says so instead of showing a zero that looks like a result. */
export function salesTiles(n: SalesNumbers, currency: string): SalesTile[] {
  const none = n.orders === 0;
  return [
    { label: "Ad spend", value: moneyMinor(n.spentMinor, currency) },
    { label: "Visits from ads", value: n.visits.toLocaleString("en-US") },
    { label: n.orders === 1 ? "Order from ads" : "Orders from ads", value: n.orders.toLocaleString("en-US"), ...(none && n.spentMinor > 0 ? { hint: "None counted yet" } : {}) },
    { label: "Sales from ads", value: moneyMinor(n.salesMinor, currency), ...(none && n.spentMinor > 0 ? { hint: "None counted yet" } : {}) },
  ];
}

/** "as of 3:42 PM" in the reader's time zone. */
export function asOfLabel(iso: string, tz = "UTC"): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return `as of ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz })}`;
  } catch {
    return `as of ${d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" })}`;
  }
}

export const STORE_NOT_CONNECTED = {
  title: "Your store's own sales",
  badge: "Not connected",
  body: "Komendly can't see your store's orders yet, so the numbers above are only what Facebook counted from your ads. They can run a day behind and can differ from your store's own report.",
} as const;
