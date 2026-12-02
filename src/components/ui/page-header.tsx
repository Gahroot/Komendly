// The header every app page starts with: an optional back link, ONE title, ONE line under it, and one optional
// action on the right (stacks under the text on a phone). Studio type: Fraunces title (font-display), 15px body,
// a 4px-grid rhythm (mt-2 under the title). Use it instead of a hand-built <h1> so every page has the same size and spacing.
// There is another, older header at components/page-header.tsx (sans, eyebrow): new and reworked pages use this one.
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";

export interface PageHeaderProps {
  /** The page name in plain words ("My ads"). Sentence case. */
  title: ReactNode;
  /** One short line about what the page is for. */
  description?: ReactNode;
  /** A single button or link shown on the right (below the text on a phone). */
  action?: ReactNode;
  /** Where "Back" goes; omit on top-level pages. */
  backHref?: string;
  backLabel?: string;
  className?: string;
}

export function PageHeader({ title, description, action, backHref, backLabel = "Back", className }: PageHeaderProps) {
  return (
    <header className={cn("flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between", className)}>
      <div className="min-w-0">
        {backHref ? (
          <Link href={backHref} className="-ml-1 mb-1 inline-flex min-h-11 items-center gap-1.5 rounded-md px-1 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
            <ArrowLeft aria-hidden className="size-4" />
            {backLabel}
          </Link>
        ) : null}
        <h1 className="font-display text-balance text-3xl font-medium leading-[1.1] tracking-tight sm:text-4xl">{title}</h1>
        {description ? <p className="mt-2 max-w-2xl text-[15px] text-muted-foreground">{description}</p> : null}
      </div>
      {action ? <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div> : null}
    </header>
  );
}
