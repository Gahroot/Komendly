"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { OzzyLazy } from "@/components/ozzy/OzzyLazy";
import { cn } from "@/lib/utils";
import { BrandMark } from "@/components/brand-mark";
import { isActiveLink, type AdsNavLink } from "@/lib/ads/home-model";

export type { AdsNavLink } from "@/lib/ads/home-model";

/** Links in the bar from `sm` up; the page you are on is marked. */
export function AdsDesktopLinks({ links }: { links: AdsNavLink[] }) {
  const pathname = usePathname();
  return (
    <div className="hidden items-center gap-1 sm:flex">
      {links.map((l) => (
        <Button key={l.href} asChild variant="ghost" size="sm" className={cn("h-11", isActiveLink(pathname, l.href) && "bg-accent text-foreground")}>
          <Link href={l.href} aria-current={isActiveLink(pathname, l.href) ? "page" : undefined}>{l.label}</Link>
        </Button>
      ))}
    </div>
  );
}

/** Hamburger + night sheet for the studio nav below `sm`. Ozzy naps at the bottom. */
export function AdsMobileMenu({ links, cta }: { links: AdsNavLink[]; cta?: AdsNavLink }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="size-11 sm:hidden" aria-label="Open menu"><Menu className="size-5" /></Button>
      </SheetTrigger>
      <SheetContent side="right" className="flex w-[82vw] max-w-xs flex-col">
        <SheetHeader className="pb-2">
          <SheetTitle className="flex items-center gap-2 text-xl">
            <BrandMark className="size-7" />
            Komendly
          </SheetTitle>
          <SheetDescription className="sr-only">Site navigation</SheetDescription>
        </SheetHeader>
        <nav className="flex flex-col gap-1 px-4">
          {links.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              onClick={() => setOpen(false)}
              aria-current={isActiveLink(pathname, l.href) ? "page" : undefined}
              className={cn(
                "flex h-12 items-center rounded-xl px-3 text-base font-medium transition-colors hover:bg-accent",
                isActiveLink(pathname, l.href) ? "bg-accent text-foreground" : "text-muted-foreground",
              )}
            >
              {l.label}
            </Link>
          ))}
          {cta && (
            <Link href={cta.href} onClick={() => setOpen(false)} className="spellbar__cta mt-4 inline-flex h-12 items-center justify-center rounded-2xl font-semibold">
              {cta.label}
            </Link>
          )}
        </nav>
        <div className="mt-auto flex items-end justify-center pb-6 opacity-90">
          {open && <OzzyLazy size={96} perch="ground" speech={false} pose={{ form: "chill", expression: "sleepy", motion: "sleep" }} />}
        </div>
      </SheetContent>
    </Sheet>
  );
}
