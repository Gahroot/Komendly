// Class strings for the two buttons every page uses, so a hand-built link looks the same as the shared primitives.
// Primary = the gold Studio button (`.spellbar__cta`, studio.css), one per screen. Secondary = a quiet outlined pill.
// Both are 44px+ tall for thumbs. Use them on <Link>/<a>/<button>; for a normal shadcn button keep <Button>.

/** The one gold button on a screen ("Go to my ads", "Try again"). */
export const primaryActionClass =
  "spellbar__cta inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl px-6 text-[15px] font-semibold";

/** A calmer second choice next to the gold one ("Go home", "Your brands"). */
export const secondaryActionClass =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-border px-6 text-[15px] font-medium text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** A text link under a button ("Your brands"): underlined, still a 44px tap target. */
export const textLinkClass =
  "inline-flex min-h-11 items-center text-sm text-muted-foreground underline underline-offset-4 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 rounded-md";
