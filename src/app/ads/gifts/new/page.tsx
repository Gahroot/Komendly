import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdsNav } from "@/components/ads/ads-nav";
import { NewGiftView } from "@/components/growth/gift-new-view";
import { getCurrentUser } from "@/lib/auth";

export const metadata: Metadata = { title: { absolute: "Send a gift" }, robots: { index: false, follow: false } };

/** The short gift form. Admins get the outreach variant (source admin_outreach, enforced server-side by User.isAdmin). */
export default async function NewGiftPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/ads/login?next=/ads/gifts/new");
  return (
    <div className="min-h-screen bg-background text-foreground">
      <AdsNav signedIn />
      <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-10">
        <NewGiftView admin={user.isAdmin} />
      </main>
    </div>
  );
}
