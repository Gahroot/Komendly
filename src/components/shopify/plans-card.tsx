"use client";

import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { getPlan, planDisplayName } from "@/lib/ads/billing-config";
import { useShopifyBilling } from "./billing-context";

/**
 * What a Shopify-billed account sees where other accounts see the plan cards: the two plans the Shopify app sells (same
 * names and prices as in the Shopify admin) and one link to choose them THERE. Nothing here can start a payment.
 */
// Not imported from lib/shopify/core (it pulls node:crypto into the browser bundle). A test keeps it equal to SHOPIFY_PLAN_KEYS.
export const SHOPIFY_PLANS_SHOWN = ["starter", "ad_department"] as const;

export function ShopifyPlansCard() {
  const shopify = useShopifyBilling();
  if (!shopify) return null;
  const plans = SHOPIFY_PLANS_SHOWN.map((k) => getPlan(k)).filter((p): p is NonNullable<ReturnType<typeof getPlan>> => Boolean(p));
  return (
    <section id="trial-upsell" aria-labelledby="shopify-plans-title" className="space-y-4" data-shopify-plans>
      <div className="space-y-1">
        <h2 id="shopify-plans-title" className="text-2xl font-semibold tracking-tight">Want more ads?</h2>
        <p className="text-sm text-muted-foreground">Plans are billed by Shopify. Pick one in your Shopify admin and your credits show up here.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {plans.map((p) => (
          <Card key={p.key}>
            <CardHeader>
              <CardTitle>{planDisplayName(p)}</CardTitle>
              <CardDescription><span className="text-3xl font-semibold text-foreground">${(p.priceCents / 100).toFixed(0)}</span> / month</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2 text-sm">{p.highlights.map((h) => <li key={h} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />{h}</li>)}</ul>
            </CardContent>
            <CardFooter><Button asChild variant="outline" className="w-full"><a href={shopify.adminUrl} target="_blank" rel="noopener noreferrer" data-shopify-billing>Choose {planDisplayName(p)} in Shopify</a></Button></CardFooter>
          </Card>
        ))}
      </div>
    </section>
  );
}
