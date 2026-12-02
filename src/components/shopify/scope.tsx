import type { ReactNode } from "react";
import { getCurrentUser } from "@/lib/auth";
import { shopifyBillingFor } from "@/lib/shopify/billing-mode";
import { ShopifyBillingProvider } from "./billing-context";

/** Server wrapper: tells every buy button below it that this account is billed by Shopify (see billing-context). */
export async function ShopifyBillingScope({ children }: { children: ReactNode }) {
  const user = await getCurrentUser().catch(() => null);
  const shopify = user ? await shopifyBillingFor({ userId: user.id }) : null;
  return <ShopifyBillingProvider value={shopify ? { adminUrl: shopify.adminUrl } : null}>{children}</ShopifyBillingProvider>;
}
