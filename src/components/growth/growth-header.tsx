import Image from "next/image";

/** One header for the gifts, refer and showcase pages: Ozzy, a serif heading, one plain line. Same width and spacing everywhere. */
export function GrowthHeader({ title, lead, ozzy = "/brand/ozzy-joyful-happy.png", kicker }: { title: string; lead: React.ReactNode; ozzy?: string; kicker?: string }) {
  return (
    <header className="flex items-start gap-4">
      <Image src={ozzy} alt="" width={80} height={80} unoptimized className="size-14 shrink-0 [image-rendering:pixelated] sm:size-20" />
      <div className="min-w-0">
        {kicker && <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[var(--studio-gold)]">{kicker}</p>}
        <h1 className="font-display text-balance text-[1.9rem] font-medium leading-[1.08] tracking-[-0.02em] sm:text-4xl">{title}</h1>
        <p className="mt-2 text-pretty text-base text-muted-foreground">{lead}</p>
      </div>
    </header>
  );
}

/** Skeleton for a growth page while the server loads it (same width as the real page). */
export function GrowthPageSkeleton({ blocks = 3 }: { blocks?: number }) {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading">
      <div className="flex items-start gap-4">
        <div data-slot="skeleton" className="size-14 shrink-0 animate-pulse rounded-2xl bg-accent sm:size-20" />
        <div className="min-w-0 flex-1 space-y-3">
          <div data-slot="skeleton" className="h-8 w-3/4 animate-pulse rounded-md bg-accent" />
          <div data-slot="skeleton" className="h-4 w-full animate-pulse rounded-md bg-accent" />
        </div>
      </div>
      {Array.from({ length: blocks }, (_, i) => <div key={i} data-slot="skeleton" className="h-40 animate-pulse rounded-3xl bg-accent" />)}
    </div>
  );
}
