import type { Metadata } from "next";
import Link from "next/link";
import { Film, Lock, Plus } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { getOrCreateWorkspace } from "@/lib/ads/workspace";
import { loadHubItems } from "@/lib/hub/load-summary";
import { canMakeTestimonials, testimonialVideosLeft } from "@/lib/hub/summary";
import { HubItemTile } from "@/components/hub/hub-items";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { primaryActionClass, secondaryActionClass } from "@/components/ui/action-styles";

export const metadata: Metadata = { title: { absolute: "Testimonial videos" } };
export const dynamic = "force-dynamic";

export default async function TestimonialsHome() {
  const user = await getCurrentUser();
  if (!user) return null;
  const ws = await getOrCreateWorkspace(user);
  const items = await loadHubItems(user, ws, { app: "testimonials", limit: 24 });
  const allowed = canMakeTestimonials(user);
  const left = testimonialVideosLeft(user);
  const make = allowed ? "Make a testimonial" : "Unlock testimonials";
  return (
    <div className="space-y-8">
      <PageHeader
        title="Your testimonial videos"
        description={allowed ? `${left} ${left === 1 ? "video" : "videos"} left.` : "Testimonial videos are made from a real customer review. Included with some plans, or buy a pack."}
        action={
          <>
            <Link href="/dashboard/videos" className={`${secondaryActionClass} min-h-11`}>All videos</Link>
            {/* One gold button per screen: with no videos yet the empty state below carries it. */}
            {items.length ? (
              <Link href="/dashboard/create-fal" className={`${primaryActionClass} min-h-11`}>
                {allowed ? <Plus aria-hidden className="size-4" /> : <Lock aria-hidden className="size-4" />}
                {make}
              </Link>
            ) : null}
          </>
        }
      />
      {items.length ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{items.map((i) => <HubItemTile key={i.id} item={i} />)}</div>
      ) : (
        <EmptyState icon={Film} title="No testimonial videos yet." action={{ label: make, href: "/dashboard/create-fal" }} />
      )}
    </div>
  );
}
