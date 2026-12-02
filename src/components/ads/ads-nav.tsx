import Link from "next/link";
import { Button } from "@/components/ui/button";
import { navLinks, type AdsNavLink } from "@/lib/ads/home-model";
import { AdsAccountMenu } from "./ads-account-menu";
import { AdsDesktopLinks, AdsMobileMenu } from "./ads-mobile-menu";
import { BrandMark } from "@/components/brand-mark";
import { HideInShell } from "@/components/hub/shell-context";

const TRY: AdsNavLink = { href: "/ads/signup", label: "Try free" };

/**
 * The /ads/* top bar. Signed in: Home, Your brands, Ad Coach, Gifts, Pricing + the account menu (see SIGNED_IN_LINKS).
 * Signed out: Pricing, Blog, Sign in + "Try free". The paused Autopilot page and the old dashboard are not linked here.
 */
export function AdsNav({ signedIn, extraLinks = [] }: { signedIn: boolean; extraLinks?: AdsNavLink[] }) {
  const links = navLinks(signedIn, extraLinks);
  return (
    <HideInShell>
    <header className="sticky top-0 z-40 border-b bg-background/70 backdrop-blur-xl">
      <nav aria-label="Main" className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link href={signedIn ? "/ads/app" : "/"} className="flex min-h-11 items-center gap-2 font-[family-name:var(--font-fraunces)] text-lg font-semibold tracking-tight">
          <BrandMark className="size-7" />
          Komendly
        </Link>
        <div className="flex items-center gap-1">
          <AdsDesktopLinks links={links} />
          {!signedIn && <Button asChild size="sm" className="ml-1"><Link href={TRY.href}>{TRY.label}</Link></Button>}
          {signedIn && <AdsAccountMenu />}
          <AdsMobileMenu links={links} cta={signedIn ? undefined : { href: "/ads/signup", label: "Make my free ads" }} />
        </div>
      </nav>
    </header>
    </HideInShell>
  );
}
