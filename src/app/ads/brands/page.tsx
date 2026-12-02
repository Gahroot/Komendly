import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { AdsBrandList } from "@/components/ads/ads-brand-list";
import { getOrCreateWorkspace } from "@/lib/ads/workspace";
import { agencyEnabled, isAgencyWorkspace } from "@/lib/customer-intel/agency-server";
import { AdsNav } from "@/components/ads/ads-nav";

export const metadata = { title: { absolute: "Your brands" }, robots: { index: false, follow: false } };

export default async function AdsBrandsPage() {
  const user = await getCurrentUser();
  if (!user) redirect(`/ads/login?next=${encodeURIComponent("/ads/brands")}`);
  const ws = await getOrCreateWorkspace(user);
  const agency = isAgencyWorkspace(ws) && (await agencyEnabled());
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn extraLinks={agency ? [{ href: "/ads/agency", label: "Your clients" }] : []} />
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-8 sm:px-6">
        <div className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">Your brands</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            This is what Ozzy knows about each of your websites. Check it once, and every new ad uses it.
          </p>
        </div>
        <AdsBrandList />
      </main>
    </div>
  );
}
