// Shared look for the Ad Coach and the Ozzy Ad Department pages: one header, one gold button, one chip, one soft card.
// Server-safe (no hooks). Tokens come from the Studio styles that /ads/layout.tsx already loads.
import Image from "next/image";
import { cn } from "@/lib/utils";

/** The ONE primary button on a screen (Studio's gold button). 44px+ tall. Pair it with a <button> or a <Link>. */
export const GOLD_BUTTON = "spellbar__cta inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-6 text-base font-semibold disabled:pointer-events-none disabled:opacity-60";
/** Quiet buttons and chips: 44px tall, night fill, warm hairline. */
export const QUIET_BUTTON = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[var(--studio-gold)]/25 bg-white/[0.04] px-4 text-sm font-medium text-foreground transition-colors hover:border-[var(--studio-gold)]/50 hover:bg-white/[0.08] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--studio-gold)] disabled:pointer-events-none disabled:opacity-50";
/** A soft panel. */
export const PANEL = "rounded-2xl border border-[var(--studio-gold)]/15 bg-white/[0.04] shadow-[inset_0_1px_0_#ffffff12]";

export const OZZY_IMAGES = {
  hello: "/brand/ozzy-classic-happy.png",
  working: "/brand/ozzy-creator-focused.png",
  done: "/brand/ozzy-joyful-happy.png",
  oops: "/brand/ozzy-classic-confused.png",
  love: "/brand/ozzy-classic-love.png",
} as const;

/** Kicker + serif title + one plain line, with Ozzy beside it. */
export function OzzyPageHeader({ kicker, title, line, mood = "hello", back }: { kicker: string; title: string; line: string; mood?: keyof typeof OZZY_IMAGES; back?: React.ReactNode }) {
  return (
    <header className="space-y-3">
      {back}
      <div className="flex items-start gap-4">
        <Image src={OZZY_IMAGES[mood]} alt="" width={72} height={72} unoptimized className="size-14 shrink-0 [image-rendering:pixelated] sm:size-[72px]" />
        <div className="min-w-0">
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--studio-gold)]">{kicker}</p>
          <h1 className="font-display mt-1.5 text-balance text-[1.75rem] font-medium leading-[1.1] tracking-[-0.02em] sm:text-4xl">{title}</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{line}</p>
        </div>
      </div>
    </header>
  );
}

/** "Ozzy is working": a quiet moving bar with no percentage (nobody knows one), announced politely. */
export function WorkingBar({ className }: { className?: string }) {
  return (
    <div className={cn("h-1.5 overflow-hidden rounded-full bg-white/10", className)} aria-hidden>
      <div className="h-full w-1/3 animate-pulse rounded-full bg-[var(--studio-gold)]" />
    </div>
  );
}
