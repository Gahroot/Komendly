// Shopify App Store rule 1.2.1: a store that installed Komendly from Shopify is charged ONLY through the Shopify Billing API.
// So on komendly.com, an account that belongs to an installed shop (ShopifyShop with no uninstalledAt) never sees or reaches
// a Stripe purchase (plan, $9 unlock, editor pass, top-up, customer portal). Uninstalled shops are ordinary customers again.
// Server only (Prisma). The pure bits (admin URL, refusal text) live in ./core.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { BILLED_BY_SHOPIFY_MESSAGE, shopifyAdminAppUrl, shopifyEnv } from "./core";

export interface ShopifyBilling {
  shopDomain: string;
  /** The Komendly app inside this store's Shopify admin: plans are chosen and changed there. */
  adminUrl: string;
}

type Where = { userId?: string | null; workspaceId?: string | null };

/** The installed shop that bills this user/workspace, or null for an ordinary (Stripe) account. Never throws. */
export async function shopifyBillingFor(w: Where): Promise<ShopifyBilling | null> {
  const or = [w.userId ? { userId: w.userId } : null, w.workspaceId ? { workspaceId: w.workspaceId } : null].filter((x): x is { userId: string } | { workspaceId: string } => x !== null);
  if (!or.length) return null;
  try {
    const shop = await prisma.shopifyShop.findFirst({ where: { uninstalledAt: null, OR: or }, select: { shopDomain: true }, orderBy: { installedAt: "desc" } });
    if (!shop) return null;
    return { shopDomain: shop.shopDomain, adminUrl: shopifyAdminAppUrl(shop.shopDomain, shopifyEnv()?.apiKey) };
  } catch {
    return null;
  }
}

/** 409 for a Stripe route when the caller is Shopify-billed; null = go ahead. Defence in depth behind the hidden buttons. */
export async function refuseIfShopifyBilled(w: Where): Promise<NextResponse | null> {
  const b = await shopifyBillingFor(w);
  if (!b) return null;
  return NextResponse.json({ error: BILLED_BY_SHOPIFY_MESSAGE, code: "billed_by_shopify", manageUrl: b.adminUrl }, { status: 409 });
}
