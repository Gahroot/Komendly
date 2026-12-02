"use client";

import { useSyncExternalStore } from "react";
import Image from "next/image";
import Link from "next/link";
import useSWR from "swr";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { adsFetcher } from "@/lib/ads/run-client";
import { giftMessage, postGiftShared, type GiftView } from "@/lib/ads/gift-client";
import { GiftStatusBadge } from "./gift-status";
import { LinkShare } from "./link-share";
import { opensText } from "./gift-model";
import { PreviewImage } from "@/components/ads/ad-media";

const noop = () => () => undefined;
const OUTLINE = "inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-border px-4 text-sm font-medium transition-colors hover:bg-white/[0.08]";

/** What one gift's page says: the link to send (with Copy) as soon as it exists, the 3 ads as they land, or what to do if it failed. */
export function GiftProgressView({ g, origin }: { g: GiftView; origin: string }) {
  const link = `${origin}/gift/${g.token}`;
  const msg = giftMessage(g, link);
  const done = g.status === "ready";
  const failed = g.status === "failed";
  const slots = Array.from({ length: g.expected }, (_, i) => g.ads[i] ?? null);

  return (
    <div className="space-y-6">
      <Link href="/ads/gifts" className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" aria-hidden />All gifts</Link>
      <header className="flex items-start gap-4">
        <Image src={done ? "/brand/ozzy-joyful-happy.png" : "/brand/ozzy-creator-focused.png"} alt="" width={80} height={80} unoptimized className="size-14 shrink-0 [image-rendering:pixelated] sm:size-20" />
        <div className="min-w-0 space-y-2">
          <GiftStatusBadge gift={g} />
          <h1 className="font-display text-balance text-[1.7rem] font-medium leading-tight tracking-[-0.02em] sm:text-4xl">
            {done ? `${g.businessName}'s 3 ads are ready` : failed ? "Ozzy couldn't finish this one" : `Ozzy is making 3 ads for ${g.businessName}`}
          </h1>
          <p className="text-sm text-muted-foreground">
            {done ? "Send them the link. They see the ads with your name on them, and can make their own free ads."
              : failed ? "Their website didn't give Ozzy enough to work with. This gift doesn't count toward your allowance."
              : "It takes a little while. You can send the link now: their page fills in as each ad lands."}
          </p>
        </div>
      </header>

      {failed ? (
        <section className="glass space-y-3 rounded-3xl p-5 sm:p-6" data-gift-state="failed">
          <Link href="/ads/gifts/new" className="spellbar__cta inline-flex h-14 w-full items-center justify-center rounded-xl px-5 text-base font-semibold">Try another website</Link>
          <Link href="/ads/app" className={`${OUTLINE} w-full`}>Make ads for my own website</Link>
        </section>
      ) : (
        <section className="glass space-y-4 rounded-3xl p-5 sm:p-6" aria-labelledby="send-title" data-gift-state={done ? "ready" : "making"}>
          <div>
            <h2 id="send-title" className="text-lg font-semibold">Send this link to {g.recipientName ?? g.businessName}</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">{opensText(g.viewCount)}</p>
          </div>
          <LinkShare link={link} label="Gift link" shareTitle={msg.subject} subject={msg.subject} shareText={msg.text} onShare={(c) => postGiftShared(g.id, c)} />
          <a href={`/gift/${g.token}`} target="_blank" rel="noopener noreferrer" className={`${OUTLINE} w-full`}>
            Preview what they&apos;ll see <ExternalLink className="size-4" aria-hidden />
          </a>
          <details className="rounded-xl border border-border px-4 text-sm">
            <summary className="flex min-h-11 cursor-pointer items-center font-medium">See the message</summary>
            <p className="whitespace-pre-wrap pb-1 text-muted-foreground">{msg.text}</p>
            <p className="pb-3 pt-1 text-xs text-muted-foreground">This is what Text it, WhatsApp, Email it and Share send. Copy sends nothing: you paste the link where you like.</p>
          </details>
        </section>
      )}

      {!failed && (
        <section aria-label="Their 3 ads" className="space-y-3">
          <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
            {slots.map((ad, i) => (
              <div key={ad?.id ?? `slot-${i}`} className="studio-frame aspect-square overflow-hidden rounded-xl p-1 sm:rounded-2xl sm:p-1.5">
                {ad ? (
                  <PreviewImage src={ad.imageUrl} alt={ad.headline} compact className="size-full rounded-lg" />
                ) : (
                  <div className="flex size-full items-center justify-center rounded-lg bg-gradient-to-br from-white/[0.06] to-white/[0.02]">
                    <span className="flex flex-col items-center gap-2 text-[11px] text-muted-foreground sm:text-xs"><span className="size-2 animate-ping rounded-full bg-[var(--studio-gold)]" aria-hidden />Drawing…</span>
                  </div>
                )}
              </div>
            ))}
          </div>
          {done && <Link href="/ads/app" className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">Make ads for my own website</Link>}
        </section>
      )}
    </div>
  );
}

/** Right after creating a gift: polls until Ozzy is done, shows ads as they land, then the link is the one thing to do. */
export function GiftProgress({ initial }: { initial: GiftView }) {
  const { data } = useSWR<GiftView>(`/api/ads/gifts/${initial.id}`, adsFetcher, {
    fallbackData: initial,
    refreshInterval: (g) => (g && (g.status === "ready" || g.status === "failed") ? 0 : 3000),
  });
  const origin = useSyncExternalStore(noop, () => window.location.origin, () => "");
  return <GiftProgressView g={data ?? initial} origin={origin} />;
}
