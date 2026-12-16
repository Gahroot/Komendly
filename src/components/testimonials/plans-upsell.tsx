import Link from "next/link";
import { Check } from "lucide-react";
import { getPlan, type AdsPlanKey } from "@/lib/ads/billing-config";
import { formatCents } from "@/lib/ads/billing-format";
import { planCheckoutPath } from "@/lib/ads/plan-checkout";
import { checkoutTerms } from "@/lib/ads/public-offer";
import { FIRST_VIDEO_OFFER, formatUsd, GUARANTEE, perVideoUsd, VIDEO_PACK_OFFER, videosLabel } from "@/lib/first-video-offer";
import { planAppsSummary, TESTIMONIALS_PER_MONTH, testimonialMonthlyPlans } from "@/lib/hub/money-model";

/** Live testimonial video options on /testimonials: one-off packs + live monthly Ozzy plan(s). */
export function PlansUpsell() {
  const monthlyPlans = testimonialMonthlyPlans()
    .map((k) => ({ key: k, tier: getPlan(k), videos: TESTIMONIALS_PER_MONTH[k] }))
    .filter((x): x is { key: AdsPlanKey; tier: NonNullable<ReturnType<typeof getPlan>>; videos: number } => Boolean(x.tier));

  const cols = monthlyPlans.length > 1 ? "md:grid-cols-2 lg:grid-cols-4" : "md:grid-cols-3";

  return (
    <div className={`mx-auto grid max-w-6xl gap-6 ${cols}`}>
      <div className="pixel-frame relative flex flex-col bg-[linear-gradient(180deg,#3a2266,#1c0f36)] p-7 shadow-[0_0_60px_-20px_#ffcf4a88]">
        <p className="mb-3 w-max rounded-full bg-[var(--studio-gold)] px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[#2a0f10]">Start here</p>
        <h3 className="font-display text-2xl font-medium">{FIRST_VIDEO_OFFER.name}</h3>
        <p className="mt-1 text-sm text-muted-foreground">Try your first review videos with zero monthly commitment.</p>
        <p className="mt-5 flex items-baseline gap-1.5">
          <span className="font-display text-5xl font-medium tabular-nums">{formatUsd(FIRST_VIDEO_OFFER.priceCents)}</span>
          <span className="text-muted-foreground">once</span>
        </p>
        <p className="mt-2 text-sm text-foreground">
          {videosLabel(FIRST_VIDEO_OFFER.minutes)} · <span className="font-semibold text-[var(--studio-gold)]">{perVideoUsd(FIRST_VIDEO_OFFER.priceCents, FIRST_VIDEO_OFFER.minutes)} per video</span>
        </p>
        <ul className="mb-7 mt-6 flex-1 space-y-2.5 border-t border-border pt-5">
          {[...FIRST_VIDEO_OFFER.bonuses, "No subscription, no auto-renew", GUARANTEE].map((f) => (
            <li key={f} className="flex items-start gap-2.5 text-sm text-foreground/90">
              <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-[var(--studio-gold)]" />
              {f}
            </li>
          ))}
        </ul>
        <Link href="/register?flow=first_video" className="spellbar__cta inline-flex h-12 w-full items-center justify-center rounded-2xl px-5 font-semibold">
          Get {FIRST_VIDEO_OFFER.name}
        </Link>
      </div>

      <div className="pixel-frame relative flex flex-col bg-[oklch(0.2_0.07_295/0.62)] p-7">
        <h3 className="font-display text-2xl font-medium">{VIDEO_PACK_OFFER.name}</h3>
        <p className="mt-1 text-sm text-muted-foreground">Stock up on videos whenever new reviews roll in.</p>
        <p className="mt-5 flex items-baseline gap-1.5">
          <span className="font-display text-5xl font-medium tabular-nums">{formatUsd(VIDEO_PACK_OFFER.priceCents)}</span>
          <span className="text-muted-foreground">once</span>
        </p>
        <p className="mt-2 text-sm text-foreground">
          {videosLabel(VIDEO_PACK_OFFER.minutes)} · <span className="font-semibold text-[var(--studio-gold)]">{perVideoUsd(VIDEO_PACK_OFFER.priceCents, VIDEO_PACK_OFFER.minutes)} per video</span>
        </p>
        <ul className="mb-7 mt-6 flex-1 space-y-2.5 border-t border-border pt-5">
          {[
            "Videos never expire · up to 60s each",
            "Ready-to-post vertical 9:16 MP4s, no watermark",
            "Choice of 24 realistic presenters",
            "No subscription — buy again anytime",
          ].map((f) => (
            <li key={f} className="flex items-start gap-2.5 text-sm text-foreground/90">
              <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-[var(--studio-gold)]" />
              {f}
            </li>
          ))}
        </ul>
        <Link href="/register?flow=video_pack" className="inline-flex h-12 w-full items-center justify-center rounded-2xl border border-border px-5 font-semibold text-foreground transition-colors hover:bg-accent">
          Get {VIDEO_PACK_OFFER.name}
        </Link>
      </div>

      {monthlyPlans.map(({ key, tier, videos }) => (
        <div key={key} className="pixel-frame relative flex flex-col bg-[oklch(0.2_0.07_295/0.62)] p-7">
          <h3 className="font-display text-2xl font-medium">Ozzy {tier.name}</h3>
          <p className="mt-1 text-sm text-muted-foreground">Monthly testimonial videos plus full Ad Packs and Ozzy Studio.</p>
          <p className="mt-5 flex items-baseline gap-1">
            <span className="font-display text-5xl font-medium tabular-nums">{formatCents(tier.priceCents)}</span>
            <span className="text-muted-foreground">/month</span>
          </p>
          <p className="mt-2 text-sm text-foreground">
            {videosLabel(videos)}/month · <span className="font-semibold text-[var(--studio-gold)]">+ all Ozzy apps</span>
          </p>
          <ul className="mb-7 mt-6 flex-1 space-y-2.5 border-t border-border pt-5">
            {planAppsSummary(key).map((f) => (
              <li key={f} className="flex items-start gap-2.5 text-sm text-foreground/90">
                <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-[var(--studio-gold)]" />
                {f}
              </li>
            ))}
          </ul>
          <Link href={planCheckoutPath(key, false)} className="inline-flex h-12 w-full items-center justify-center rounded-2xl border border-border px-5 font-semibold text-foreground transition-colors hover:bg-accent">
            Choose Ozzy {tier.name}
          </Link>
          <p className="mt-3 text-center text-xs text-muted-foreground">{checkoutTerms(tier)}</p>
        </div>
      ))}
    </div>
  );
}
