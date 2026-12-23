"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { href: "/admin/ads", label: "Overview" },
  { href: "/admin/ads/executive", label: "Executive" },
  { href: "/admin/ads/scoreboard", label: "Scoreboard" },
  { href: "/admin/ads/funnel", label: "Funnel" },
  { href: "/admin/ads/signups", label: "Sign-ups" },
  { href: "/admin/ads/growth", label: "Growth" },
  { href: "/admin/ads/ops", label: "Ops" },
  { href: "/admin/ads/revenue", label: "Revenue" },
  { href: "/admin/ads/finance", label: "Finance" },
  { href: "/admin/ads/product", label: "Product" },
  { href: "/admin/ads/outcomes", label: "Outcomes" },
  { href: "/admin/ads/referrals", label: "Referrals" },
  { href: "/admin/ads/gifts", label: "Gifts" },
  { href: "/admin/ads/outbound", label: "Kly" },
  { href: "/admin/ads/intent", label: "Intent" },
  { href: "/admin/ads/partners", label: "Partners" },
  { href: "/admin/ads/client-pages", label: "Client pages" },
  { href: "/admin/ads/features", label: "Ad of week" },
  { href: "/admin/ads/workspaces", label: "Workspaces" },
  { href: "/admin/ads/refunds", label: "Refunds" },
  { href: "/admin/ads/churn", label: "Churn" },
  { href: "/admin/ads/abuse", label: "Abuse" },
  { href: "/admin/ads/jobs", label: "Jobs" },
  { href: "/admin/ads/engine", label: "Engine" },
  { href: "/admin/ads/flags", label: "Flags" },
  { href: "/admin/ads/emails", label: "Emails" },
  { href: "/admin/ads/inbox", label: "Inbox" },
  { href: "/admin/ads/support", label: "Support" },
  { href: "/admin/ads/incidents", label: "Incidents" },
  { href: "/admin/ads/ops-agent", label: "Ops agent" },
];

export function AdminAdsNav() {
  const pathname = usePathname();
  return (
    <nav className="flex flex-wrap gap-1 glass-subtle rounded-xl p-1" aria-label="Ad Packs admin">
      {TABS.map((t) => {
        const active = t.href === "/admin/ads" ? pathname === t.href : pathname.startsWith(t.href);
        return (
          <Link
            key={t.href}
            href={t.href}
            className={cn(
              "rounded-lg px-3 py-1.5 text-sm transition-colors",
              active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
            )}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
