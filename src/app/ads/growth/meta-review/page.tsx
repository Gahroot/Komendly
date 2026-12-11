import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AdsNav } from "@/components/ads/ads-nav";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getCookieUser } from "@/lib/auth";
import { AdsHttpError } from "@/lib/ads/workspace";
import { META_LEAD_REVIEW_PATH } from "@/lib/ads/meta/review-policy";
import { createReviewWorkspace, leadReviewReady, requireReviewTarget, reviewConnection, reviewDeliveries, reviewSubscription, reviewWorkspace, startReviewConsent } from "@/lib/ads/meta/review-server";

export const metadata: Metadata = { title: { absolute: "Meta lead review" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

async function signedInUserId() {
  const user = await getCookieUser();
  if (!user) redirect(`/ads/login?next=${encodeURIComponent(META_LEAD_REVIEW_PATH)}`);
  return user.id;
}

async function signedInReviewTarget() {
  return requireReviewTarget(await signedInUserId()).catch((e) => {
    if (e instanceof AdsHttpError && e.status === 404) notFound();
    throw e;
  });
}

async function provision() {
  "use server";
  const userId = await signedInUserId();
  const ok = await createReviewWorkspace(userId).then(() => true, () => false);
  redirect(ok ? META_LEAD_REVIEW_PATH : `${META_LEAD_REVIEW_PATH}?issue=workspace`);
}

async function connect() {
  "use server";
  const target = await signedInReviewTarget();
  const url = await startReviewConsent(target).catch(() => null);
  redirect(url ?? `${META_LEAD_REVIEW_PATH}?issue=consent`);
}

async function subscribe() {
  "use server";
  const target = await signedInReviewTarget();
  const subscribed = await reviewSubscription(target, "subscribe").catch(() => false);
  redirect(subscribed ? META_LEAD_REVIEW_PATH : `${META_LEAD_REVIEW_PATH}?issue=subscription`);
}

export default async function MetaLeadReviewPage({ searchParams }: { searchParams: Promise<{ issue?: string }> }) {
  const { target, exists } = await reviewWorkspace(await signedInUserId()).catch((e) => {
    if (e instanceof AdsHttpError && e.status === 404) notFound();
    throw e;
  });
  const { issue } = await searchParams;
  const [connection, ready] = await Promise.all([exists ? reviewConnection(target).catch(() => null) : Promise.resolve(false), leadReviewReady()]);
  const [subscribed, deliveries] = connection ? await Promise.all([
    reviewSubscription(target, "read").catch(() => null), reviewDeliveries(target),
  ]) : [null, []] as const;
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
        <Card>
          <CardHeader>
            <CardTitle><h1 className="font-display text-2xl">Meta lead review</h1></CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <p>Connect the dedicated test Page to receive a sample lead. This setup cannot publish or run ads.</p>
            <dl className="grid gap-2">
              <div><dt className="inline font-medium">Test Page: </dt><dd className="inline break-all">{target.pageId}</dd></div>
              <div><dt className="inline font-medium">Test form: </dt><dd className="inline break-all">{target.formId}</dd></div>
            </dl>
            {connection === null ? <p role="alert">Review setup is blocked. Check that this workspace and Page are reserved for review.</p> : null}
            {!ready ? <p role="status">Lead delivery is off. Check the webhook and lead alerts settings.</p> : null}
            {issue === "workspace" ? <p role="alert">Review workspace could not be created. Open your regular Komendly workspace first.</p> : null}
            {issue === "consent" ? <p role="alert">Meta sign-in was not completed. Check access to the test Page and try again.</p> : null}
            {issue === "subscription" ? <p role="alert">Meta did not confirm the subscription. Check both permissions and try again.</p> : null}
            {subscribed === true ? <p role="status">Meta confirms this Page is subscribed to leadgen. Send a sample from the Lead Ads Testing Tool.</p> : null}
            {connection && subscribed === null ? <p role="status">Could not read the current subscription from Meta.</p> : null}
            <div className="flex flex-wrap gap-2">
              {!exists && <form action={provision}><Button type="submit" className="min-h-11">Create review workspace</Button></form>}
              {exists && connection !== null && <form action={connect}><Button type="submit" variant={connection ? "outline" : "default"} className="min-h-11">{connection ? "Reconnect Meta" : "Connect Meta for leads"}</Button></form>}
              {connection && subscribed !== true && <form action={subscribe}><Button type="submit" disabled={!ready} className="min-h-11">Subscribe test Page</Button></form>}
              <Button asChild variant="link" className="min-h-11"><Link href="/ads/growth">Open Ozzy&apos;s desk</Link></Button>
            </div>
            {connection && <section aria-labelledby="review-leads" className="space-y-2 border-t border-border pt-4">
              <h2 id="review-leads" className="font-medium">Recent test leads</h2>
              {deliveries.length ? <ul className="space-y-2">{deliveries.map((lead) => (
                <li key={lead.leadgenId} className="break-all">
                  <span>Lead {lead.leadgenId}</span>{" · "}
                  <time dateTime={lead.receivedAt.toISOString()}>{lead.receivedAt.toISOString().replace("T", " ").slice(0, 19)} UTC</time>
                  {lead.notifiedAt ? " · Email notification recorded" : " · No email notification recorded"}
                </li>
              ))}</ul> : <p>No test leads received. Reload this page after sending a sample from Meta.</p>}
            </section>}
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
