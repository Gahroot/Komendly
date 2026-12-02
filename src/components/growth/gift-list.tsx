"use client";

import Link from "next/link";
import useSWR from "swr";
import { Gift } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { adsFetcher } from "@/lib/ads/run-client";
import { giftLink, postGiftShared, type GiftListResponse, type GiftView } from "@/lib/ads/gift-client";
import { PreviewImage } from "@/components/ads/ad-media";
import { GiftStatusBadge } from "./gift-status";
import { GIFT_UNVERIFIED, opensText } from "./gift-model";
import { LoadError } from "./load-error";
import { useCopy } from "./link-share";
import { COPY_LABEL } from "./share-model";

function CopyLink({ gift }: { gift: GiftView }) {
  // The link is only built when it is tapped (it needs the page's address).
  const { ui, copy } = useCopyLazy(gift);
  return (
    <button type="button" onClick={() => void copy()} className="inline-flex h-11 min-w-28 items-center justify-center rounded-xl border border-border px-3 text-sm font-medium hover:bg-white/[0.06]">
      {COPY_LABEL[ui]}
    </button>
  );
}

function useCopyLazy(gift: GiftView) {
  // window is only touched inside the click, never while rendering on the server.
  const link = typeof window === "undefined" ? "" : giftLink(gift.token);
  return useCopy(link, () => postGiftShared(gift.id, "copy"));
}

/** The gifts list as plain rows: the business, how many times it was opened, a status in words and a Copy link button. */
export function GiftRows({ gifts }: { gifts: GiftView[] }) {
  return (
    <ul className="space-y-3">
      {gifts.map((g) => (
        <li key={g.id} className="glass flex flex-col gap-3 rounded-2xl p-3 sm:flex-row sm:items-center sm:p-4">
          <Link href={`/ads/gifts/${g.id}`} className="flex min-h-14 min-w-0 flex-1 items-center gap-3">
            <div className="size-14 shrink-0 overflow-hidden rounded-xl bg-white/[0.05]">
              {g.ads[0] ? <PreviewImage src={g.ads[0].imageUrl} compact className="size-full" /> : <Gift className="m-4 size-6 text-muted-foreground" aria-hidden />}
            </div>
            <div className="min-w-0">
              <p className="truncate font-medium">{g.businessName}</p>
              <p className="text-xs text-muted-foreground">{g.domain}</p>
              <p className="text-xs text-muted-foreground">
                {g.status === "failed" ? "Doesn't count toward your gifts" : opensText(g.viewCount)}
                {g.claimedAt && <span className="text-[var(--studio-gold)]"> · They started their own ads</span>}
              </p>
            </div>
          </Link>
          <div className="flex items-center justify-between gap-2 sm:justify-end">
            <GiftStatusBadge gift={g} />
            {g.status !== "failed" && <CopyLink gift={g} />}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The top of /ads/gifts once the data is in: ONE button (send a gift), or the plain reason you can't right now. */
export function GiftsTop({ data }: { data: GiftListResponse }) {
  const q = data.quota;
  if (!q.ok) {
    return (
      <section className="glass space-y-3 rounded-3xl p-5 text-sm text-muted-foreground" data-gift-state="used">
        <p>{q.message}</p>
        {q.perk === "trial" && <Link href="/ads/billing" className="spellbar__cta inline-flex h-12 items-center rounded-xl px-5 font-semibold">See plans</Link>}
      </section>
    );
  }
  if (!data.emailVerified) return <p data-gift-state="unverified" className="glass rounded-3xl p-5 text-sm text-muted-foreground">{GIFT_UNVERIFIED}</p>;
  return (
    <Link href="/ads/gifts/new" data-gift-state="can-send" className="spellbar__cta inline-flex h-14 w-full items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold">
      <Gift className="size-5" aria-hidden />Send a gift
    </Link>
  );
}

export function GiftListBody({ data }: { data: GiftListResponse }) {
  return (
    <div className="space-y-6">
      <GiftsTop data={data} />
      <section aria-labelledby="sent-title" className="space-y-3">
        <h2 id="sent-title" className="text-lg font-semibold">Your gifts</h2>
        {data.gifts.length === 0 ? (
          <p data-empty="gifts" className="rounded-3xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No gifts yet. Each one shows here with its status and how many times it was opened.</p>
        ) : (
          <GiftRows gifts={data.gifts} />
        )}
      </section>
    </div>
  );
}

export function GiftList() {
  const { data, error, mutate } = useSWR<GiftListResponse>("/api/ads/gifts", adsFetcher, { refreshInterval: 15000 });
  if (error && !data) return <LoadError message="We couldn't load your gifts." onRetry={() => void mutate()} />;
  if (!data) {
    return (
      <div className="space-y-3" aria-busy="true" aria-label="Loading your gifts">
        <Skeleton className="h-14 rounded-xl" />
        {[0, 1, 2].map((i) => <Skeleton key={i} className="h-20 rounded-2xl" />)}
      </div>
    );
  }
  return <GiftListBody data={data} />;
}
