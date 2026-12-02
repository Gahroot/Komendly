// "Nothing here yet" in one shape: a soft icon tile, ONE line, an optional short hint, ONE gold button, and at most
// one quiet text link. (Reclaim / Tripadvisor / Untitled all do exactly this: no second button, no paragraph.)
// The button is a link when you pass `href`, a button when you pass `onClick`. Keep `title` to a single line.
import type { ReactNode } from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { primaryActionClass, textLinkClass } from "./action-styles";

export interface EmptyStateAction {
  label: string;
  href?: string;
  onClick?: () => void;
}

export interface EmptyStateProps {
  icon: LucideIcon;
  /** The one line ("You have no ads yet."). */
  title: ReactNode;
  /** Optional short hint under it ("Paste your website to make 10."). */
  description?: ReactNode;
  /** The ONE primary button. */
  action: EmptyStateAction;
  /** Optional quiet text link under the button. */
  secondary?: { label: string; href: string };
  className?: string;
}

export function EmptyState({ icon: Icon, title, description, action, secondary, className }: EmptyStateProps) {
  return (
    <section className={cn("flex flex-col items-center rounded-3xl border border-dashed border-border px-6 py-12 text-center sm:py-16", className)}>
      <span aria-hidden className="flex size-14 items-center justify-center rounded-2xl bg-primary/15 text-primary">
        <Icon className="size-6" />
      </span>
      <h2 className="font-display mt-5 text-balance text-xl font-medium tracking-tight sm:text-2xl">{title}</h2>
      {description ? <p className="mt-2 max-w-sm text-[15px] text-muted-foreground">{description}</p> : null}
      {action.href ? (
        <Link href={action.href} className={cn(primaryActionClass, "mt-6")}>{action.label}</Link>
      ) : (
        <button type="button" onClick={action.onClick} className={cn(primaryActionClass, "mt-6")}>{action.label}</button>
      )}
      {secondary ? <Link href={secondary.href} className={cn(textLinkClass, "mt-2")}>{secondary.label}</Link> : null}
    </section>
  );
}
