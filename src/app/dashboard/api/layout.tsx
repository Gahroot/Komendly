import { redirectAdsCustomersToAds } from "@/lib/hub/customer-kind-server";

export const dynamic = "force-dynamic";

/** "Ozzy for agents" is a developer page: an ads customer is sent to their ads, unless they already connected an agent (then they keep it to manage it). */
export default async function AgentsLayout({ children }: { children: React.ReactNode }) {
  await redirectAdsCustomersToAds({ keepIfAgentConnected: true });
  return children;
}
