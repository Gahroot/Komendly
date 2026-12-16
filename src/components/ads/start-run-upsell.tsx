"use client";

import { useState } from "react";
import { TrackOnMount } from "@/components/analytics/track-on-mount";
import Link from "next/link";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
// The real inbox (the same address as the rest of the site); local so it can't collide with a shared support constant.
const HELP_EMAIL = "hello@getkomendly.com";
/** Blocks where the owner may simply be on the wrong account (or have an old one): they get ways out, not just "See plans". */
const WRONG_ACCOUNT_CODES: readonly string[] = ["trial_used", "device_used", "domain_used", "ip_used"];
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { clearPendingRun } from "@/lib/ads/run-client";

const TITLES: Record<string, string> = {
  trial_used: "You've used your free trial",
  device_used: "A free trial was already used on this device",
  domain_used: "This website already got its free ads",
  ip_used: "A free trial was already used on this network",
  insufficient_credits: "You're out of credits",
};

const PERKS = ["Monthly ad credits", "Every ratio: 4:5, 1:1 and 9:16", "Ads for every kind of customer", "Animated video ads"];

/** Shown when starting a run hits a 402 (trial used, device used, out of credits). */
export function StartRunUpsell({ code, message }: { code: string; message: string }) {
  const [leaving, setLeaving] = useState(false);
  const wrongAccount = WRONG_ACCOUNT_CODES.includes(code);
  async function otherAccount() {
    setLeaving(true);
    clearPendingRun();
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    window.location.href = "/ads/login";
  }
  return (
    <Card className="glow-primary w-full max-w-md pt-8">
      <TrackOnMount event="upsell_view" params={{ placement: "start_blocked", code }} />
      <CardHeader className="space-y-3">
        <CardTitle className="text-xl">{TITLES[code] ?? "Pick a plan to keep going"}</CardTitle>
        <CardDescription>{message}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="space-y-2 text-sm">
          {PERKS.map((p) => (
            <li key={p} className="flex items-center gap-2"><Check className="size-4 text-primary" />{p}</li>
          ))}
        </ul>
      </CardContent>
      <CardFooter className="flex flex-col gap-2 sm:flex-row">
        <Button asChild className="w-full sm:flex-1"><Link href="/ads/billing" onClick={() => clearPendingRun()}>{code === "insufficient_credits" ? "Get more credits" : "See plans"}</Link></Button>
        <Button asChild variant="outline" className="w-full sm:flex-1"><Link href="/ads/app" onClick={() => clearPendingRun()}>Back to home</Link></Button>
      </CardFooter>
      {wrongAccount && (
        <CardFooter className="flex flex-col gap-1 border-t pt-4 text-sm sm:flex-row sm:flex-wrap">
          <p className="w-full text-muted-foreground">Used a different email before? Or think this is a mistake?</p>
          <Button type="button" variant="outline" className="h-11 w-full sm:w-auto" disabled={leaving} onClick={() => void otherAccount()}>{leaving ? "Signing out…" : "Sign in to a different account"}</Button>
          <Button asChild variant="ghost" className="h-11 w-full sm:w-auto"><Link href="/ads/forgot-password" onClick={() => clearPendingRun()}>Forgot password</Link></Button>
          <Button asChild variant="ghost" className="h-11 w-full sm:w-auto"><a href={`mailto:${HELP_EMAIL}?subject=${encodeURIComponent("My free ads")}`}>Write to us</a></Button>
        </CardFooter>
      )}
    </Card>
  );
}
