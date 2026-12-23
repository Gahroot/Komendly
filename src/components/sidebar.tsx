"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Activity, Home, Sparkles, Megaphone, Video, Library, Gift, CreditCard, Settings, KeyRound, LogOut, Users, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { useUser } from "@/hooks/useUser";
import { BrandMark } from "@/components/brand-mark";
import { WorkspaceSwitcher } from "@/components/workspaces/workspace-switcher";

export interface SidebarWallet {
  credits: number;
  freeStudioVideos: number;
  testimonialVideos: number | null;
}

interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  exact?: boolean;
  badge?: string;
  /** Other paths that light this item up. */
  also?: string[];
}

const APPS: NavItem[] = [
  { label: "Home", href: "/dashboard", icon: Home, exact: true },
  { label: "Ozzy Studio", href: "/studio", icon: Sparkles, badge: "New" },
  { label: "Ad Packs", href: "/ads/app", icon: Megaphone, also: ["/ads/runs", "/ads/brands", "/ads/start"] },
  { label: "Testimonials", href: "/dashboard/testimonials", icon: Video, also: ["/dashboard/create-fal", "/dashboard/create", "/dashboard/videos"] },
  { label: "Library", href: "/dashboard/library", icon: Library },
];
/**
 * Ads customers: three plain places. Home is where ads are made (/ads/app) and where the brands, coach and gifts live as cards;
 * every page of theirs that is not its own item lights up Home.
 */
const ADS_APPS: NavItem[] = [
  { label: "Home", href: "/ads/app", icon: Home, also: ["/ads/runs", "/ads/start", "/ads/brands", "/ads/coach", "/ads/gifts", "/ads/showcase", "/ads/team", "/ads/agency", "/ads/partner", "/ads/pricing", "/ads/bfcm", "/ads/jobber"] },
  { label: "My ads", href: "/dashboard/library", icon: Library },
  { label: "Ozzy Studio", href: "/studio", icon: Sparkles, badge: "New" },
];
/** Billing is one link, but two pages: ads customers get /ads/billing; people who bought testimonial videos keep /dashboard/billing (billingHomeHref). */
function accountItems(billingHref: string, adsOnly = false): NavItem[] {
  return [
    { label: "Meta ads", href: "/ads/meta", icon: Megaphone },
    { label: "Refer & earn", href: "/ads/refer", icon: Gift },
    { label: "Billing", href: billingHref, icon: CreditCard },
    { label: "Settings", href: "/dashboard/settings", icon: Settings },
    ...(adsOnly ? [] : [{ label: "Ozzy for agents", href: "/dashboard/api", icon: KeyRound }]),
  ];
}

/** Paid customers: where their published ads are, what they spent and brought, and the pause button (/ads/running). Goes after "My ads". */
const RUNNING_ADS: NavItem = { label: "Running ads", href: "/ads/running", icon: Activity };
/** Growth Autopilot customers: their AI Marketing Team setup, monthly limit and weekly team report (/ads/team). */
const TEAM_ADS: NavItem = { label: "Marketing team", href: "/ads/team", icon: Users };

/** The app list for this customer: Running ads appears on any paid plan, and Marketing team appears for Growth Autopilot plans. */
export function appsFor(adsOnly: boolean, runningAds: boolean, runningBadge = 0, teamAds = false): NavItem[] {
  const base = (adsOnly ? ADS_APPS : APPS).map((item) =>
    teamAds && item.href === "/ads/app" && item.also
      ? { ...item, also: item.also.filter((p) => p !== "/ads/team") }
      : item,
  );
  if (!runningAds && !teamAds) return base;
  const at = base.findIndex((i) => i.href === (adsOnly ? "/dashboard/library" : "/ads/app")) + 1;
  // The count is things waiting for the owner (asks to OK + new leads); more than 9 reads "9+".
  const running: NavItem = runningBadge > 0 ? { ...RUNNING_ADS, badge: runningBadge > 9 ? "9+" : String(runningBadge) } : RUNNING_ADS;
  const extra: NavItem[] = [...(teamAds ? [TEAM_ADS] : []), ...(runningAds ? [running] : [])];
  return [...base.slice(0, at), ...extra, ...base.slice(at)];
}

function isActive(pathname: string, item: NavItem): boolean {
  const hit = (p: string) => pathname === p || pathname.startsWith(p + "/");
  return item.exact ? pathname === item.href : hit(item.href) || (item.also ?? []).some(hit);
}

function NavLink({ item, pathname, onNavigate }: { item: NavItem; pathname: string; onNavigate?: () => void }) {
  const active = isActive(pathname, item);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors duration-200",
        active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
      )}
    >
      <Icon aria-hidden className={cn("size-[18px]", active && "text-[var(--studio-gold)]")} />
      {item.label}
      {item.badge ? (
        <span className="ml-auto rounded-full bg-[var(--studio-gold)] px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[var(--studio-gold-ink)]">{item.badge}</span>
      ) : null}
      {active ? <span aria-hidden className="absolute inset-y-2 left-0 w-[3px] bg-[var(--studio-gold)]" /> : null}
    </Link>
  );
}

/** The Ozzy app switcher: one nav for every app, one wallet in the footer. `homeHref` is where the logo goes (ads customers: /ads/app). */
export function Sidebar({ wallet, billingHref = "/ads/billing", adsOnly = false, runningAds = false, runningBadge = 0, teamAds = false, homeHref = "/dashboard", onNavigate }: { wallet?: SidebarWallet; billingHref?: string; adsOnly?: boolean; runningAds?: boolean; runningBadge?: number; teamAds?: boolean; homeHref?: string; onNavigate?: () => void }) {
  const pathname = usePathname();
  const { user, logout } = useUser();
  const displayName = user?.name || user?.email?.split("@")[0] || "You";

  return (
    <div className="flex h-full flex-col text-foreground">
      <div className="flex h-16 items-center px-6">
        <Link href={homeHref} onClick={onNavigate} className="font-display flex items-center gap-2 text-xl font-semibold tracking-tight">
          <BrandMark className="size-7" />
          Komendly
        </Link>
      </div>

      <WorkspaceSwitcher className="mx-3 mb-1 w-auto" />
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-3" aria-label="Apps">
        <div className="space-y-1">
          {appsFor(adsOnly, runningAds, runningBadge, teamAds).map((item) => <NavLink key={item.href} item={item} pathname={pathname} onNavigate={onNavigate} />)}
        </div>
        <div className="space-y-1">
          <p className="px-3 pb-1 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">Account</p>
          {accountItems(billingHref, adsOnly).map((item) => <NavLink key={item.href} item={item} pathname={pathname} onNavigate={onNavigate} />)}
        </div>
      </nav>

      <div className="space-y-3 border-t border-border p-4">
        {wallet ? (
          <Link href={billingHref} onClick={onNavigate} className="block rounded-xl border border-border px-3 py-2.5 text-sm hover:bg-accent/60" aria-label="Your Ozzy wallet">
            <span className="flex items-baseline gap-1.5">
              <span className="font-display text-xl tabular-nums text-[var(--studio-gold)]">{wallet.credits}</span>
              <span className="text-muted-foreground">Ozzy {wallet.credits === 1 ? "credit" : "credits"}</span>
            </span>
            <span className="mt-1 block text-xs text-muted-foreground">
              {wallet.freeStudioVideos} free Studio {wallet.freeStudioVideos === 1 ? "video" : "videos"} left
              {wallet.testimonialVideos !== null ? ` · ${wallet.testimonialVideos} testimonial ${wallet.testimonialVideos === 1 ? "video" : "videos"}` : ""}
            </span>
          </Link>
        ) : null}
        <div className="min-w-0 px-1">
          <p className="truncate text-sm font-medium">{displayName}</p>
          <p className="truncate text-xs text-muted-foreground">{user?.email ?? ""}</p>
        </div>
        <button type="button" onClick={logout} className="flex min-h-10 w-full items-center gap-3 rounded-xl px-3 text-sm text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground">
          <LogOut aria-hidden className="size-4" /> Log out
        </button>
      </div>
    </div>
  );
}
