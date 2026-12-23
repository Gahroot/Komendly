import { activePackArm } from "@/lib/ops/self/pack-outcomes-server";
import { notFound, redirect } from "next/navigation";
import { AdsNav } from "@/components/ads/ads-nav";
import { RunScreen } from "@/components/ads/run-screen";
import { loadRunView } from "@/lib/ads/run-view";
import { openFirstPath } from "@/lib/ads/client-workspaces-server";
import { AdsHttpError, requireWorkspaceMember } from "@/lib/ads/workspace";
import { RunShareCard } from "@/components/hubs/run-share-card";
import { SwitchAccountCard } from "@/components/ads/switch-account-card";
import { getCurrentUser } from "@/lib/auth";
import { NextStepBanner } from "@/components/ads/next-step-banner";
import { nextStepFor } from "@/lib/customer-intel/state-server";
import { prisma } from "@/lib/prisma";
import { CheckoutReturnTracker } from "@/components/analytics/checkout-return-tracker";
import { loadCheckoutPixel } from "@/lib/ads/checkout-pixel";
import { syncAdsCheckout } from "@/lib/ads/billing-sync";
import { withQuery } from "@/lib/hub/safe-next";
import { unlockPackCouponId } from "@/lib/ads/billing-config";
import { checkoutReturnState } from "@/lib/ads/plan-checkout";
import { GiveawayEnteredNote } from "@/components/giveaway/giveaway-entered-note";

export const metadata = { title: { absolute: "Your ads" }, robots: { index: false, follow: false } };

export default async function AdRunPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ checkout?: string; session_id?: string } & Record<string, string | string[] | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const { checkout, session_id } = sp;
  let member;
  try {
    member = await requireWorkspaceMember({ runId: id });
  } catch (error) {
    if (error instanceof AdsHttpError && error.status === 401) redirect(`/ads/login?next=${encodeURIComponent(withQuery(`/ads/runs/${id}`, sp))}`); // keeps ?offer=… and UTM through login
    // Signed in, but the pack belongs to another account (e.g. made via ChatGPT/Shopify with a different login): offer a switch.
    const user = await getCurrentUser();
    const exists = user ? await prisma.adRun.findUnique({ where: { id }, select: { id: true } }) : null;
    if (!user || !exists) notFound();
    return (
      <div className="min-h-screen bg-background text-foreground">
        <AdsNav signedIn />
        <main className="mx-auto max-w-6xl px-4 py-16">
          <SwitchAccountCard email={user.email} next={`/ads/runs/${id}`} />
        </main>
      </div>
    );
  }
  const first = await openFirstPath(member.user, member.workspace, withQuery(`/ads/runs/${id}`, sp));
  if (first) redirect(first);
  // The $9 unlock returns here: fulfil the session now (idempotent with the webhook) so the pack opens on first paint
  // even when the webhook is late. loadRunView then sees the payment and re-creates any files that had expired.
  const sync = checkout === "success" ? await syncAdsCheckout(session_id, member.workspace.parentWorkspaceId ?? member.workspace.id) : null;
  const run = await loadRunView(id);
  if (!run) notFound();
  // Outcome verification reads `pack_opened` ("Opened" tier). Nothing wrote it before. One row per run, finished packs only,
  // members only (requireWorkspaceMember above). Direct insert: this is not a Meta funnel step, so no CAPI forward. Never blocks the page.
  if (["completed", "partial"].includes(run.status)) {
    try {
      const seen = await prisma.adsEvent.findFirst({ where: { name: "pack_opened", runId: id }, select: { id: true } });
      if (!seen) await prisma.adsEvent.create({ data: { name: "pack_opened", workspaceId: member.workspace.id, userId: member.user.id, runId: id, props: {} } });
    } catch { /* analytics must never break the page */ }
  }
  const [packArm, next, checkoutPixel] = await Promise.all([
    run.isTrial && member.workspace.ownerId === member.user.id
      ? activePackArm(prisma, member.workspace.id).catch(() => null)
      : Promise.resolve(null),
    nextStepFor(member.workspace), // null unless sys_simplicity is on
    checkout === "success" ? loadCheckoutPixel(session_id, member.workspace.parentWorkspaceId ?? member.workspace.id) : Promise.resolve(null),
  ]);
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <main className="mx-auto max-w-6xl px-4 py-10">
        <GiveawayEnteredNote userId={member.user.id} className="mb-6" />
        {next && <NextStepBanner action={next} />}
        {/* The $9 unlock returns here: browser Purchase with the same event_id as the webhook's CAPI event (dedup). */}
        {checkout === "success" && <CheckoutReturnTracker outcome="success" pixel={checkoutPixel} />}
        <RunScreen initial={run} packArm={packArm} unlockCredit={Boolean(unlockPackCouponId()) && !member.workspace.stripeSubscriptionId} returnState={sync ? checkoutReturnState(sync) : undefined} />
        <RunShareCard runId={id} />
      </main>
    </div>
  );
}
