import Link from "next/link";
import { BrandMark } from "@/components/brand-mark";

/** Page frame for the ads sign-up / sign-in / reset screens: just the logo above the card, no menu to wander off to. */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen text-foreground">
      <header className="relative z-20">
        <div className="mx-auto flex h-16 max-w-6xl items-center px-4 sm:px-6">
          <Link href="/" className="font-display flex items-center gap-2 text-xl font-semibold tracking-tight text-foreground">
            <BrandMark className="size-8" />
            Komendly
          </Link>
        </div>
      </header>
      {children}
    </div>
  );
}
