"use client";

// The page you land on when something is missing (404) or broke (error boundary): Ozzy, one plain title, one sentence,
// then buttons. Plain words only: never a status code, error text or stack trace. `HomeAction` is the way out and reads
// the signed-in person: an ads customer gets "Back to my ads", everyone else "Go home" (rule: lib/hub/customer-kind.ts).
// `StatusPage` = the whole screen; `standalone` adds the night sky (root 404/error have no layout around them; /ads and /dashboard do).
import Image from "next/image";
import Link from "next/link";
import { StudioBackdrop } from "@/components/studio/studio-backdrop";
import { StudioRoot } from "@/components/studio/studio-spell";
import { useUser } from "@/hooks/useUser";
import { homeLinkFor } from "@/lib/hub/customer-kind";
import { cn } from "@/lib/utils";
import { primaryActionClass, secondaryActionClass } from "./action-styles";

/** The way out. Signed-in ads customer: "Back to my ads"; signed out (or a testimonial customer): "Go home". */
export function HomeAction({ variant = "primary", className }: { variant?: "primary" | "secondary"; className?: string }) {
  const { user } = useUser();
  const { href, label } = homeLinkFor(user);
  return <Link href={href} className={cn(variant === "primary" ? primaryActionClass : secondaryActionClass, className)}>{label}</Link>;
}

/** The "Try again" button of an error screen (the one gold button). */
export function TryAgainButton({ onClick }: { onClick: () => void }) {
  return <button type="button" onClick={onClick} className={primaryActionClass}>Try again</button>;
}

export interface StatusPageProps {
  title: string;
  message: string;
  /** Ozzy picture under /public/brand. */
  image?: string;
  /** Buttons, gold one first. */
  children: React.ReactNode;
  /** Draw the night sky and fill the screen (root-level pages). */
  standalone?: boolean;
}

export function StatusPage({ title, message, image = "/brand/ozzy-classic-confused.png", children, standalone = false }: StatusPageProps) {
  const card = (
    <main className={cn("flex items-center justify-center px-4", standalone ? "min-h-dvh" : "min-h-[70dvh]")}>
      <div className="flex w-full max-w-md flex-col items-center">
        <Image src={image} alt="" width={144} height={144} unoptimized priority className="relative z-10 -mb-5 size-32 [image-rendering:pixelated] sm:size-36" />
        <div className="glass w-full rounded-3xl px-6 pb-8 pt-10 text-center sm:px-8 sm:pb-10">
          <h1 className="font-display text-balance text-3xl font-medium tracking-tight">{title}</h1>
          <p className="mt-3 text-[15px] text-muted-foreground">{message}</p>
          <div className="mt-8 flex flex-col justify-center gap-2 sm:flex-row">{children}</div>
        </div>
      </div>
    </main>
  );
  if (!standalone) return card;
  return (
    <StudioRoot className="studio-app relative isolate min-h-dvh">
      <StudioBackdrop />
      {card}
    </StudioRoot>
  );
}
