"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import {
  LayoutDashboard,
  Users,
  Video,
  CreditCard,
  Settings,
  LogOut,
  User,
  ArrowLeft,
  BarChart3,
  LineChart as LineChartIcon,
  Megaphone,
  Sparkles,
  Cpu,
  UserPlus,
  Gift,
  RotateCcw,
  TrendingDown,
  DollarSign,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { useUser } from "@/hooks/useUser";
import { ThemeToggle } from "@/components/theme-toggle";
import { OzzyLazy } from "@/components/ozzy/OzzyLazy";

const navGroups = [
  {
    label: "HQ",
    items: [
      { label: "Ozzy HQ", href: "/admin", icon: LayoutDashboard },
      { label: "Money", href: "/admin/money", icon: DollarSign },
      { label: "Users", href: "/admin/users", icon: Users },
    ],
  },
  {
    label: "Ad Packs",
    items: [
      { label: "Overview", href: "/admin/ads", icon: Megaphone, exact: true },
      { label: "Workspaces", href: "/admin/ads/workspaces", icon: Users },
      { label: "Jobs & engine", href: "/admin/ads/jobs", icon: Cpu, also: ["/admin/ads/engine"] },
      { label: "Sign-ups", href: "/admin/ads/signups", icon: UserPlus },
      { label: "Funnel", href: "/admin/ads/funnel", icon: BarChart3, also: ["/admin/ads/growth"] },
      { label: "Referrals & partners", href: "/admin/ads/referrals", icon: Gift, also: ["/admin/ads/partners"] },
      { label: "Client pages", href: "/admin/ads/client-pages", icon: Megaphone },
      { label: "Refunds", href: "/admin/ads/refunds", icon: RotateCcw },
      { label: "Churn", href: "/admin/ads/churn", icon: TrendingDown },
    ],
  },
  { label: "Ozzy Studio", items: [{ label: "Studio sessions", href: "/admin/studio", icon: Sparkles }] },
  {
    label: "Testimonials",
    items: [
      { label: "Videos", href: "/admin/videos", icon: Video },
      { label: "Revenue", href: "/admin/revenue", icon: CreditCard },
      { label: "Analytics", href: "/admin/analytics", icon: LineChartIcon },
      { label: "Price survey", href: "/admin/price-survey", icon: LineChartIcon },
    ],
  },
  { label: "Settings", items: [{ label: "Settings", href: "/admin/settings", icon: Settings }] },
] as const satisfies readonly { label: string; items: readonly { label: string; href: string; icon: unknown; exact?: boolean; also?: readonly string[] }[] }[];

function navActive(pathname: string, item: { href: string; exact?: boolean; also?: readonly string[] }): boolean {
  if (item.href === "/admin" || item.exact) return pathname === item.href;
  const hit = (p: string) => pathname === p || pathname.startsWith(p + "/");
  return hit(item.href) || (item.also ?? []).some(hit);
}

interface AdminSidebarProps {
  onNavigate?: () => void;
}

export function AdminSidebar({ onNavigate }: AdminSidebarProps) {
  const pathname = usePathname();
  const { user, logout } = useUser();

  const displayName = user?.name || user?.email?.split("@")[0] || "Admin";
  const displayEmail = user?.email || "";
  const initials = displayName
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);

  return (
    <div className="flex h-full flex-col text-sidebar-foreground">
      {/* Logo */}
      <div className="flex h-16 items-center justify-between px-6 pr-3">
        <Link href="/admin" className="flex items-center gap-2">
          <OzzyLazy size={36} speech={false} pose={{ form: "classic", expression: "happy", motion: "idle" }} />
          <span className="leading-tight">
            <span className="block text-lg font-semibold tracking-tight">Ozzy HQ</span>
            <span className="block text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Admin</span>
          </span>
        </Link>
        <ThemeToggle />
      </div>

      <Separator className="bg-sidebar-border" />

      {/* Back to the app Link */}
      <div className="px-3 py-2">
        <Link
          href="/dashboard"
          className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to the app
        </Link>
      </div>

      <Separator className="bg-sidebar-border" />

      {/* Navigation */}
      <nav className="flex-1 space-y-4 overflow-y-auto px-3 py-4">
        {navGroups.map((group) => (
          <div key={group.label} className="space-y-1">
            {group.label ? <p className="px-3 pb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{group.label}</p> : null}
            {group.items.map((item) => {
              const isActive = navActive(pathname, item);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "relative flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors duration-200",
                    isActive
                      ? "bg-sidebar-accent text-sidebar-accent-foreground shadow-[var(--glass-rim)]"
                      : "text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground"
                  )}
                >
                  <Icon className={cn("h-[18px] w-[18px]", isActive && "text-primary")} />
                  {item.label}
                  {isActive && <span className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-primary" />}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      <Separator className="bg-sidebar-border" />

      {/* User Section */}
      <div className="p-4">
        <div className="flex items-center gap-3 rounded-xl glass-subtle p-3">
          <Avatar className="h-9 w-9">
            <AvatarImage src="" alt={displayName} />
            <AvatarFallback className="bg-primary text-primary-foreground">
              {initials || <User className="h-4 w-4" />}
            </AvatarFallback>
          </Avatar>
          <div className="flex-1 overflow-hidden">
            <p className="truncate text-sm font-medium text-foreground">
              {displayName}
            </p>
            <p className="truncate text-xs text-muted-foreground">{displayEmail}</p>
          </div>
        </div>

        <motion.div
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.98 }}
          className="mt-3"
        >
          <Button
            variant="ghost"
            className="w-full justify-start gap-3 text-muted-foreground hover:bg-card hover:text-destructive"
            onClick={logout}
          >
            <LogOut className="h-4 w-4" />
            Logout
          </Button>
        </motion.div>
      </div>
    </div>
  );
}
