import Link from "next/link";
import { Check, Download } from "lucide-react";
import { RUN_THEM_LINES, RUN_THEM_TITLE } from "@/lib/ads/run-them-copy";
import { AuthShell } from "@/components/hub/auth-shell";
import { SavePageInApp } from "@/components/ads/save-page-in-app";
import { SavePageOffer } from "@/components/ads/save-page-offer";
import { Button } from "@/components/ui/button";
import { loadSavePage } from "@/lib/ads/save-link-server";

// The address is the permission: never indexed, never sent on as a referrer.
export const metadata = { title: { absolute: "Save your ads" }, robots: { index: false, follow: false }, referrer: "no-referrer" as const };
export const dynamic = "force-dynamic";

/** One pack's downloads without signing in. People land here when they leave Facebook's built-in browser to save their ads. */
export default async function SaveAdsPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ checkout?: string; offer?: string }> }) {
  const [{ token }, { checkout, offer: ask }] = await Promise.all([params, searchParams]);
  const page = await loadSavePage(token);
  const signIn = <Button asChild variant="outline" size="lg" className="h-12 w-full text-base sm:w-auto"><Link href="/ads/login?next=%2Fads%2Fapp">Sign in to Komendly</Link></Button>;
  if (!page || page.ads.length === 0) {
    return (
      <AuthShell>
        <main className="mx-auto max-w-xl space-y-5 px-4 py-10 sm:px-6">
          <h1 className="font-display text-3xl font-medium">{page ? "No ads to save here yet" : "This link has expired"}</h1>
          <p className="text-muted-foreground">Sign in to see your ads and save them from there.</p>
          {signIn}
        </main>
      </AuthShell>
    );
  }
  const base = `/api/ads/save/${token}`;
  return (
    <AuthShell>
      <main className="mx-auto max-w-5xl px-4 pb-16 pt-4 sm:px-6">
        {checkout === "success" && (
          <section role="status" className="mb-8 max-w-xl space-y-3 rounded-2xl border border-primary bg-primary/5 p-5 sm:p-6">
            <h2 className="text-xl font-semibold tracking-tight">Thank you. You&apos;re in.</h2>
            <p>Next, sign in and Ozzy helps you connect your Facebook ad account. Your ads stay paused until you turn them on.</p>
            <Button asChild size="lg" className="h-12 w-full text-base"><Link href={`/ads/login?next=${encodeURIComponent(page.offerRunId ? `/ads/runs/${page.offerRunId}` : "/ads/app")}`}>Sign in and get started</Link></Button>
          </section>
        )}
        {checkout === "canceled" && <p role="status" className="mb-6 text-muted-foreground">No payment was made. Your ads are still here.</p>}
        <h1 className="font-display text-balance text-3xl font-medium leading-tight sm:text-4xl">Save your ads</h1>
        <p className="mt-2 text-muted-foreground">{page.ads.length === 1 ? "Your ad" : `Your ${page.ads.length} ads`} for {page.domain}. Tap Save under each one, or get them all in one file.</p>
        <SavePageInApp />
        <Button asChild size="lg" className="mt-6 h-12 w-full text-base sm:w-auto"><a href={base}><Download aria-hidden /> Save all in one file</a></Button>
        <ul className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {page.ads.map((ad) => (
            <li key={ad.id} className="space-y-3">
              {ad.video ? (
                <video src={ad.src} controls playsInline preload="metadata" className="w-full rounded-2xl border bg-muted" aria-label={ad.headline} />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={ad.src} alt={ad.headline} width={ad.width} height={ad.height} loading="lazy" className="h-auto w-full rounded-2xl border bg-muted" />
              )}
              <Button asChild variant="outline" className="h-12 w-full text-base"><a href={`${base}/${ad.assetId}`} aria-label={`Save ${ad.headline}`}><Download aria-hidden /> Save</a></Button>
            </li>
          ))}
        </ul>
        {page.offer && checkout !== "success" && <SavePageOffer token={token} {...page.offer} declined={page.offer.declined || checkout === "canceled" || ask === "week"} />}
        {page.offerRunId && !page.offer && checkout !== "success" && (
          <section aria-labelledby="run-them" className="mt-10 max-w-xl space-y-4 rounded-2xl border border-primary bg-primary/5 p-5 sm:p-6">
            <h2 id="run-them" className="text-xl font-semibold tracking-tight">{RUN_THEM_TITLE}</h2>
            <ul className="space-y-2 text-sm">{RUN_THEM_LINES.map((l) => <li key={l} className="flex items-start gap-2"><Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />{l}</li>)}</ul>
            <Button asChild size="lg" className="h-12 w-full text-base"><Link href={`/ads/login?next=${encodeURIComponent(`/ads/runs/${page.offerRunId}?offer=run`)}`}>Yes, show me the price</Link></Button>
          </section>
        )}
        <div className="mt-10 border-t pt-6"><p className="mb-3 text-muted-foreground">Want to change an ad or make more?</p>{signIn}</div>
      </main>
    </AuthShell>
  );
}
