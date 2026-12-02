import Link from "next/link";
import { AdsNav } from "@/components/ads/ads-nav";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { shortDate } from "@/lib/ads/billing-view";
import { getPlan, planDisplayName } from "@/lib/ads/billing-config";
import { isPaidWorkspace } from "@/lib/ads/billing-gates";

/**
 * Plan & billing for an account that belongs to an installed Shopify store. Shopify App Store rule 1.2.1: the only place
 * to buy, change or cancel is the Shopify admin (Billing API), so this page shows what the account has and sends the owner
 * there. No price list, no card form, no Stripe.
 */
export function ShopifyBillingPage({ ws, adminUrl }: { ws: { adsPlan: string; creditBalance: number; subscriptionStatus: string | null; currentPeriodEnd: Date | null; canceledAt: Date | null; suspendedAt: Date | null; trialUsedAt: Date | null }; adminUrl: string }) {
  const paid = isPaidWorkspace(ws as Parameters<typeof isPaidWorkspace>[0]);
  const plan = getPlan(ws.adsPlan);
  const headline = paid && plan ? planDisplayName(plan) : "Free ads";
  const renews = paid && ws.currentPeriodEnd ? shortDate(ws.currentPeriodEnd) : null;
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-8">
        <div className="space-y-1">
          <h1 className="text-3xl font-semibold tracking-tight">Plan & billing</h1>
          <p className="text-muted-foreground">Your Komendly plan is billed by Shopify.</p>
        </div>
        <Card data-shopify-billing-card>
          <CardHeader>
            <CardTitle>{headline}</CardTitle>
            <CardDescription>
              {paid ? (renews ? `Your plan renews on ${renews}.` : "Your plan is active.") : "You're on the free plan."} You have {ws.creditBalance} credit{ws.creditBalance === 1 ? "" : "s"}.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm text-muted-foreground">
            <p>Choosing, changing or cancelling a plan, and your receipts, are all in your Shopify admin. Open Apps, then Komendly.</p>
          </CardContent>
          <CardFooter className="flex flex-wrap gap-3">
            <Button asChild><a href={adminUrl} target="_blank" rel="noopener noreferrer" data-shopify-billing>{paid ? "Manage my plan in Shopify" : "See plans in Shopify"}</a></Button>
            <Button asChild variant="outline"><Link href="/ads/app">Back to my ads</Link></Button>
          </CardFooter>
        </Card>
      </main>
    </div>
  );
}
