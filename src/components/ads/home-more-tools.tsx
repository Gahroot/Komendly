"use client";

import { useState } from "react";
import Link from "next/link";
import { Eye, Gift, Palette, Stethoscope, Users } from "lucide-react";
import { AdWatchOptin } from "@/components/growth/ad-watch-optin";

const TILE = "group flex min-h-[72px] items-center gap-3 rounded-2xl border bg-card p-3 text-left transition-colors hover:border-[var(--studio-gold,#f5c542)]/50 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring";

function TileBody({ icon: Icon, title, line }: { icon: typeof Eye; title: string; line: string }) {
  return (
    <>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary"><Icon className="size-5" aria-hidden /></span>
      <span className="min-w-0">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted-foreground">{line}</span>
      </span>
    </>
  );
}

/** "More": the extras, small and quiet, under the ads. The competitor form stays closed until asked for. */
export function HomeMoreTools({ adWatch }: { adWatch?: { email: string } }) {
  const [watchOpen, setWatchOpen] = useState(false);
  return (
    <section aria-labelledby="home-more" className="space-y-3">
      <h2 id="home-more" className="font-mono text-[11px] font-normal uppercase tracking-[0.2em] text-muted-foreground">More</h2>
      <ul className="grid gap-2 sm:grid-cols-2">
        <li><Link href="/ads/coach" className={TILE}><TileBody icon={Stethoscope} title="Ad Coach" line="Show Ozzy how your ads did. He says which to keep." /></Link></li>
        <li><Link href="/ads/brands" className={TILE}><TileBody icon={Palette} title="Your brands" line="The logo, colours and facts Ozzy uses." /></Link></li>
        <li><Link href="/ads/gifts" className={TILE}><TileBody icon={Gift} title="Gifts" line="Send 3 free ads to a business you know." /></Link></li>
        <li><Link href="/ads/refer" className={TILE}><TileBody icon={Users} title="Give 10, get 10" line="Give a friend free ads. Get credits when they finish." /></Link></li>
        {adWatch && (
          <li className="sm:col-span-2">
            <button type="button" onClick={() => setWatchOpen((v) => !v)} aria-expanded={watchOpen} aria-controls="home-ad-watch" className={`${TILE} w-full`}>
              <TileBody icon={Eye} title="Competitor ad watch" line="Get your competitors' new ads by email every Monday." />
            </button>
          </li>
        )}
      </ul>
      {adWatch && watchOpen && (
        <div id="home-ad-watch">
          <AdWatchOptin source="dashboard" tone="app" defaultEmail={adWatch.email} title="Competitor ad watch" description="Get your competitors' new Facebook ads by email every Monday, each with a one-tap &quot;Make my version&quot;. Free; skipped when nothing is new." className="bg-card" />
        </div>
      )}
    </section>
  );
}
