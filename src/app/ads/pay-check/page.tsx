// The step between Ozzy's ad check and Stripe. Signed in; opens the first-month offer for this check, then goes straight to checkout.
// Back from Stripe without paying (?stopped=1) = the free week, then the free ads.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { PayCheck } from "@/components/ads/pay-check";
import { adsAuthHref } from "@/lib/ads/auth-flow";
import { getLaunchOfferState } from "@/lib/ads/launch-offer";
import { checkPayHref, OZZY_CHECK_COOKIE } from "@/lib/ads/ozzy-check";
import { loadCheck, openCheckOffer } from "@/lib/ads/ozzy-check-server";
import { normalizePageUrl, startHref } from "@/lib/ads/url-submit";
import { getWeekTrialState } from "@/lib/ads/week-trial-server";
import { getHomeWorkspace } from "@/lib/ads/workspace";
import { getCurrentUser } from "@/lib/auth";

export const metadata = { title: { absolute: "Start with Ozzy" }, robots: { index: false, follow: false } };

export default async function PayCheckPage({ searchParams }: { searchParams: Promise<{ url?: string | string[]; stopped?: string }> }) {
  const { url, stopped } = await searchParams;
  const site = typeof url === "string" ? normalizePageUrl(url) : null;
  if (!site) redirect("/ads/app");
  const user = await getCurrentUser();
  if (!user) redirect(adsAuthHref("signup", { next: checkPayHref(site) }));
  const [ws, jar] = await Promise.all([getHomeWorkspace(user), cookies()]);
  const check = await loadCheck(jar.get(OZZY_CHECK_COOKIE)?.value);
  if (check) await openCheckOffer(ws, check.id);
  // Already on a plan, or the price isn't open for them: the plans page tells the truth about what they can buy.
  const offer = await getLaunchOfferState(ws.id);
  if (ws.stripeSubscriptionId || !offer.open) redirect("/ads/billing");
  const isStopped = stopped === "1";
  const week = isStopped ? await getWeekTrialState(ws, new Date(), { offerOpen: true }) : null;
  return <main className="flex justify-center px-4 py-12 sm:py-20"><div className="w-full max-w-md"><PayCheck site={site} freeAdsHref={startHref(site, "leads", true)} stopped={isStopped} freeWeek={Boolean(week?.open)} /></div></main>;
}
