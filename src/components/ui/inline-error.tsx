// A problem inside a page, in plain words, with a way to try again. Never put an error object, status code or
// stack here: pass a sentence a shop owner could read. Retry is a button (`onRetry`, client pages) or a link
// (`retryHref`, server pages that reload themselves). Without either it is just the message.
import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

export const DEFAULT_ERROR_MESSAGE = "Something went wrong on our side. Please try again.";

export interface InlineErrorProps {
  message?: string;
  onRetry?: () => void;
  retryHref?: string;
  retryLabel?: string;
  className?: string;
}

const retryClass =
  "inline-flex min-h-11 items-center rounded-md px-1 text-sm font-medium text-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

export function InlineError({ message = DEFAULT_ERROR_MESSAGE, onRetry, retryHref, retryLabel = "Try again", className }: InlineErrorProps) {
  return (
    <div role="alert" className={cn("flex flex-col items-start gap-1 rounded-2xl border border-destructive/40 bg-destructive/10 p-4 sm:flex-row sm:items-center sm:gap-3", className)}>
      <p className="flex min-w-0 flex-1 items-start gap-2.5 text-[15px] text-foreground">
        <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-destructive" />
        <span>{message}</span>
      </p>
      {retryHref ? (
        <Link href={retryHref} className={retryClass}>{retryLabel}</Link>
      ) : onRetry ? (
        <button type="button" onClick={onRetry} className={retryClass}>{retryLabel}</button>
      ) : null}
    </div>
  );
}
