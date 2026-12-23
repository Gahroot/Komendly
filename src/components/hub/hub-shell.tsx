"use client";

import { useState } from "react";
import Link from "next/link";
import { Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { Sidebar, type SidebarWallet } from "@/components/sidebar";
import { BrandMark } from "@/components/brand-mark";
import { activeName, useWorkspaces } from "@/components/workspaces/workspace-context";
import { InShellContext } from "./shell-context";

interface ShellProps {
  wallet: SidebarWallet;
  billingHref?: string;
  adsOnly?: boolean;
  /** Show "Running ads" (paid plans). */
  runningAds?: boolean;
  /** Things waiting for the owner under Running ads (asks to OK + new leads), shown as a count. */
  runningBadge?: number;
  /** Show "Marketing team" (/ads/team, Growth Autopilot plan). */
  teamAds?: boolean;
  /** Where the logo goes. Ads customers: /ads/app. */
  homeHref?: string;
  /**
   * "page" (the /ads/* pages): the page scrolls as it always did, the sidebar stays put beside it. Default ("panel"): the
   * content area scrolls inside a fixed-height frame (the /dashboard pages).
   */
  scroll?: "panel" | "page";
  children: React.ReactNode;
}

/** Hub chrome, the ONE menu of every signed-in screen: app-switcher sidebar on desktop, a menu button + sheet on mobile. */
export function HubShell({ wallet, billingHref, adsOnly, runningAds, runningBadge, teamAds, homeHref = "/dashboard", scroll = "panel", children }: ShellProps) {
  const [open, setOpen] = useState(false);
  const page = scroll === "page";
  const client = activeName(useWorkspaces());
  const sidebar = (onNavigate?: () => void) => <Sidebar wallet={wallet} billingHref={billingHref} adsOnly={adsOnly} runningAds={runningAds} runningBadge={runningBadge} teamAds={teamAds} homeHref={homeHref} onNavigate={onNavigate} />;
  return (
    <InShellContext.Provider value>
      <div className={page ? "min-h-dvh lg:flex" : "flex h-dvh"}>
        <aside className={`hidden w-64 shrink-0 border-r border-border bg-[oklch(0.14_0.06_290/0.6)] backdrop-blur-xl lg:block ${page ? "lg:sticky lg:top-0 lg:h-dvh" : ""}`}>
          {sidebar()}
        </aside>
        <div className={page ? "min-w-0 flex-1" : "flex min-w-0 flex-1 flex-col overflow-hidden"}>
          <header className={`sticky top-0 z-30 flex h-16 items-center justify-between border-b border-border px-4 lg:hidden ${page ? "bg-[oklch(0.14_0.06_290/0.88)] backdrop-blur-xl" : ""}`}>
            <Link href={homeHref} className="font-display flex items-center gap-2 text-lg font-semibold">
              <BrandMark className="size-7" />
              Komendly
            </Link>
            {client ? <span className="ml-auto mr-1 max-w-36 truncate text-sm text-muted-foreground">{client}</span> : null}
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger asChild>
                <Button variant="ghost" size="icon" className="size-11 text-muted-foreground hover:text-foreground">
                  <Menu className="size-6" />
                  <span className="sr-only">Open menu</span>
                </Button>
              </SheetTrigger>
              <SheetContent side="left" className="w-72 p-0">
                <SheetTitle className="sr-only">Menu</SheetTitle>
                {sidebar(() => setOpen(false))}
              </SheetContent>
            </Sheet>
          </header>
          {page ? (
            <main>{children}</main>
          ) : (
            <main className="flex-1 overflow-auto">
              <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-10 lg:py-10">{children}</div>
            </main>
          )}
        </div>
      </div>
    </InShellContext.Provider>
  );
}
