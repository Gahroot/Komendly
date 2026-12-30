// Right after the $97 first month is paid: the next 3 months for $397, once. Anyone it isn't for goes straight on to ?next=.
import { redirect } from "next/navigation";
import { ThreeMonthsOffer } from "@/components/ads/three-months-offer";
import { syncAdsCheckout } from "@/lib/ads/billing-sync";
import { trackAdsEvent } from "@/lib/ads/events";
import { continueHref, nextPath, THREE_MONTHS_KEY } from "@/lib/ads/three-months";
import { threeMonthsOpen } from "@/lib/ads/three-months-server";
import { getHomeWorkspace } from "@/lib/ads/workspace";
import { getCurrentUser } from "@/lib/auth";

export const metadata = { title: { absolute: "Your next 3 months" }, robots: { index: false, follow: false } };

const one = (v: string | string[] | undefined): string | null => (typeof v === "string" ? v : null);
const session = (v: string | null): string | null => (v && /^cs_(test|live)_\w+$/.test(v) ? v : null);

export default async function NextThreePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const next = nextPath(one(q.next)), sessionId = session(one(q.session_id)), added = one(q.added) === "1";
  const first = added ? session(one(q.first)) : sessionId;
  const onward = continueHref(next, first);
  const user = await getCurrentUser();
  if (!user) redirect(onward);
  let ws = await getHomeWorkspace(user);
  const synced = sessionId ? await syncAdsCheckout(sessionId, ws.id) : "skipped";
  if (added) {
    if (synced === "skipped") redirect(onward);
    return <Shell><ThreeMonthsOffer state={synced === "fulfilled" ? "added" : "pending"} next={next} onward={onward} /></Shell>;
  }
  if (synced === "fulfilled") ws = await getHomeWorkspace(user);
  if (!(await threeMonthsOpen(ws).catch(() => false))) redirect(onward);
  await trackAdsEvent("upsell_shown", { workspaceId: ws.id, userId: user.id, props: { key: THREE_MONTHS_KEY, placement: "after_first_month" } });
  return <Shell><ThreeMonthsOffer state="offer" next={next} onward={onward} sessionId={sessionId} /></Shell>;
}

function Shell({ children }: { children: React.ReactNode }) {
  return <main className="flex justify-center px-4 py-12 sm:py-20"><div className="w-full max-w-md">{children}</div></main>;
}
