// Ozzy Ad Department on /ads/app: ONE compact card. Not a member: what the plan adds, in plain words, with the one upgrade link.
// Member: their three tools, each opening when ready. Server-safe: takes a plain view model, imports no server-only modules.
import Link from "next/link";
import { CalendarDays, Check, ClipboardCheck, Sparkles } from "lucide-react";
import type { AdDepartmentView, BonusCard } from "@/lib/ads/bonuses/server";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const ICONS = { website_checkup: ClipboardCheck, ad_plan: CalendarDays, hook_library: Sparkles } as const;

/** One plain line per tool (the longer blurbs and dollar "values" stay on the pricing page, where they are explained). */
const PLAIN: Record<BonusCard["kind"], string> = {
  website_checkup: "7 fixes for your website",
  ad_plan: "What to post, and when",
  hook_library: "Ready-made headlines and captions",
};

const STATUS_LINE: Record<BonusCard["status"], string> = {
  ready: "",
  working: "Ozzy is working on this. It shows up here in a few minutes.",
  needs_ads: "Ozzy builds this as soon as you have your first ads.",
  needs_site: "Make your first ads from your website and Ozzy gets started.",
};

export function AdDepartmentSection({ view }: { view: AdDepartmentView }) {
  return (
    <section aria-labelledby="ad-department">
      <Card className="gap-4 py-5">
        <CardHeader>
          <CardTitle id="ad-department" className="font-display text-xl font-medium">Ozzy Ad Department</CardTitle>
          <CardDescription>{view.member ? "Ozzy keeps these fresh for you." : "New ads every week from your website, and tools that help you post them."}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <ul className="space-y-1">
            {view.cards.map((c) => {
              const Icon = ICONS[c.kind];
              return (
                <li key={c.kind} className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-0.5 text-sm">
                  {view.member ? <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" /> : <Check aria-hidden className="size-4 shrink-0 text-[var(--studio-gold,currentColor)]" />}
                  <span className="min-w-0 flex-1"><span className="block font-medium">{c.title}</span><span className="block text-xs text-muted-foreground">{PLAIN[c.kind]}</span></span>
                  {view.member && c.status === "ready" ? <Link href={`/ads/app/department/${c.kind}`} className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline">Open</Link> : null}
                  {view.member && c.status !== "ready" ? <span className="basis-full pl-7 text-xs text-muted-foreground">{STATUS_LINE[c.status]}</span> : null}
                </li>
              );
            })}
          </ul>
          {!view.member && <Button asChild variant="outline" className="h-11 w-full sm:w-auto"><Link href="/ads/pricing">See what&apos;s included</Link></Button>}
        </CardContent>
      </Card>
    </section>
  );
}
