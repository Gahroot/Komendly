import { Clock } from "lucide-react";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { getPlan, offerFirstPaymentCents, planDisplayName } from "@/lib/ads/billing-config";
import { formatCents } from "@/lib/ads/billing-format";
import { formatCountdown } from "@/lib/ads/offer-value";
import { launchOfferTerms, type BillingLaunchOffer } from "@/lib/ads/plan-checkout";
import { BillingActionButton } from "./billing-action-button";

/** An open launch offer at the top of billing (first after a canceled Checkout), with time left and a resume button. */
export function LaunchOfferSlot({ item, now }: { item: BillingLaunchOffer; now: Date }) {
  const { offer, expiresAt, declined } = item;
  const plan = getPlan(offer.plan);
  const today = formatCents(offerFirstPaymentCents(offer));
  const left = expiresAt ? formatCountdown(expiresAt.getTime() - now.getTime()) : "";
  const name = plan ? planDisplayName(plan) : offer.name;
  return (
    <Card className="glow-primary border-2 border-primary" data-launch-offer={offer.key}>
      <CardHeader>
        {left && <CardDescription className="inline-flex items-center gap-1.5 font-medium tabular-nums text-foreground"><Clock className="size-4" aria-hidden />{left} left at this price</CardDescription>}
        <CardTitle className="font-display text-2xl">{declined ? `Your ${today} first month of ${name} is still open` : `${name}: your first month for ${today}`}</CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">{launchOfferTerms(offer)}</CardContent>
      <CardFooter>
        <BillingActionButton endpoint="/api/ads-billing/checkout" body={{ kind: "offer", key: offer.key, placement: declined ? "billing_resume" : "billing_offer" }} label={declined ? `Resume checkout for ${today}` : `Start for ${today}`} />
      </CardFooter>
    </Card>
  );
}
