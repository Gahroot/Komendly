"use client";

import { createContext, useContext } from "react";

/**
 * Set (by the /ads layout) only for an account that belongs to an installed Shopify store. Such an account is billed by
 * Shopify, never by Stripe (Shopify App Store rule 1.2.1), so every Stripe buy button turns into a link to the plans in
 * the Shopify admin. null = an ordinary account.
 */
const ShopifyBillingContext = createContext<{ adminUrl: string } | null>(null);

export const ShopifyBillingProvider = ShopifyBillingContext.Provider;
export const useShopifyBilling = () => useContext(ShopifyBillingContext);
