"use client";

/** Plain error text with ONE way forward. Used wherever a list or a page piece fails to load. */
export function LoadError({ message, onRetry, className = "" }: { message: string; onRetry: () => void; className?: string }) {
  return (
    <div role="alert" className={`glass flex flex-col items-start gap-3 rounded-3xl p-5 ${className}`}>
      <p className="text-sm text-foreground/90">{message}</p>
      <button type="button" onClick={onRetry} className="spellbar__cta inline-flex h-11 items-center justify-center rounded-xl px-5 text-sm font-semibold">Try again</button>
    </div>
  );
}
