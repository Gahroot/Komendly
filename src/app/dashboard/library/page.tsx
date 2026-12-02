import type { Metadata } from "next";
import Link from "next/link";
import { Film, ImageIcon, Sparkles } from "lucide-react";
import { getCurrentUser } from "@/lib/auth";
import { getOrCreateWorkspace } from "@/lib/ads/workspace";
import { loadHubItems } from "@/lib/hub/load-summary";
import { loadAdsLibrary } from "@/lib/hub/load-ads-library";
import { HUB_APPS, HUB_APP_LABEL, parseHubApp, type HubApp } from "@/lib/hub/summary";
import { ADS_HOME, isAdsOnly } from "@/lib/hub/customer-kind";
import { getCustomerKind } from "@/lib/hub/customer-kind-server";
import { HubItemTile } from "@/components/hub/hub-items";
import { AdsLibrary } from "@/components/hub/ads-library";
import { PageHeader } from "@/components/ui/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { InlineError } from "@/components/ui/inline-error";
import { primaryActionClass } from "@/components/ui/action-styles";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: { absolute: "My ads" } };
export const dynamic = "force-dynamic";

/** Empty library, one button: where this tab's thing is made. */
const EMPTY: Record<HubApp | "all", { icon: typeof Film; title: string; label: string; href: string }> = {
  all: { icon: ImageIcon, title: "Nothing here yet.", label: "Make my first ads", href: ADS_HOME },
  ads: { icon: ImageIcon, title: "No ads here yet.", label: "Make my first ads", href: ADS_HOME },
  studio: { icon: Sparkles, title: "No Studio videos yet.", label: "Open Ozzy Studio", href: "/studio" },
  testimonials: { icon: Film, title: "No testimonial videos yet.", label: "Make a testimonial", href: "/dashboard/create-fal" },
};

export default async function LibraryPage({ searchParams }: { searchParams: Promise<{ app?: string }> }) {
  const user = await getCurrentUser();
  if (!user) return null;
  const app = parseHubApp((await searchParams).app);
  const ws = await getOrCreateWorkspace(user);

  // Ads customers: their ads, grouped by pack (website + date), with Download on every ad.
  if (isAdsOnly(await getCustomerKind(user, ws))) {
    const header = (action?: boolean) => (
      <PageHeader
        title="My ads"
        description="Every ad Ozzy made for you, newest first."
        action={action ? <Link href={ADS_HOME} className={cn(primaryActionClass, "min-h-11")}>Make new ads</Link> : undefined}
      />
    );
    let library: Awaited<ReturnType<typeof loadAdsLibrary>>;
    try {
      library = await loadAdsLibrary(ws);
    } catch {
      return (
        <div className="space-y-6">
          {header()}
          <InlineError message="We couldn't load your ads just now." retryHref="/dashboard/library" />
        </div>
      );
    }
    return (
      <div className="space-y-8">
        {header(library.packs.length > 0)}
        {library.packs.length ? (
          <AdsLibrary packs={library.packs} capped={library.capped} />
        ) : (
          <EmptyState icon={ImageIcon} title="You have no ads yet." description="Paste your website to make 10." action={{ label: "Make my first ads", href: ADS_HOME }} />
        )}
      </div>
    );
  }

  // Testimonial customers keep the mixed library (ads, Studio, testimonials) with filter tabs.
  const items = await loadHubItems(user, ws, { app, limit: 60 });
  const tabs = [{ key: null, label: "Everything" }, ...HUB_APPS.map((a) => ({ key: a, label: HUB_APP_LABEL[a] }))];
  const empty = EMPTY[app ?? "all"];
  return (
    <div className="space-y-6">
      <PageHeader title="Library" description="Everything you've made with Ozzy, newest first." />
      <nav aria-label="Filter by app" className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <Link
            key={t.label}
            href={t.key ? `/dashboard/library?app=${t.key}` : "/dashboard/library"}
            aria-current={app === t.key ? "page" : undefined}
            className={cn("inline-flex min-h-10 items-center rounded-full border px-4 text-sm", app === t.key ? "border-[var(--studio-gold)] text-foreground" : "border-border text-muted-foreground hover:text-foreground")}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      {items.length ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">{items.map((i) => <HubItemTile key={i.id} item={i} />)}</div>
      ) : (
        <EmptyState icon={empty.icon} title={empty.title} action={{ label: empty.label, href: empty.href }} />
      )}
    </div>
  );
}
