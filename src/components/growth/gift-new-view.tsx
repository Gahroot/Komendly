"use client";

import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { ArrowLeft } from "lucide-react";
import { adsFetcher } from "@/lib/ads/run-client";
import type { GiftListResponse } from "@/lib/ads/gift-client";
import { GiftForm } from "./gift-form";
import { GiftPreview } from "./gift-preview";
import { GIFT_EXPLAIN, GIFT_EXPLAIN_MORE, GIFT_UNVERIFIED, quotaBadge, quotaHint, siteDomain, type GiftFormValues } from "./gift-model";
import { GrowthHeader } from "./growth-header";
import { LoadError } from "./load-error";
import { Skeleton } from "@/components/ui/skeleton";

/** The short form with a live "what they'll see" under it. Shows a plain reason instead when the person can't send. */
export function GiftNewBody({ data, admin = false }: { data: GiftListResponse; admin?: boolean }) {
  const q = data.quota;
  const [values, setValues] = useState<GiftFormValues>({ url: "", senderName: data.senderName, recipientName: "", note: "" });
  if (!q.ok) {
    return (
      <section className="glass space-y-3 rounded-3xl p-5 text-sm text-muted-foreground" data-gift-state="used">
        <p>{q.message}</p>
        {q.perk === "trial" && <Link href="/ads/billing" className="spellbar__cta inline-flex h-12 items-center rounded-xl px-5 font-semibold">See plans</Link>}
        <Link href="/ads/gifts" className="inline-flex min-h-11 items-center text-foreground underline underline-offset-4">See my gifts</Link>
      </section>
    );
  }
  if (!data.emailVerified) return <p data-gift-state="unverified" className="glass rounded-3xl p-5 text-sm text-muted-foreground">{GIFT_UNVERIFIED}</p>;
  return (
    <div className="space-y-6" data-gift-state="form">
      <section className="studio-frame rounded-3xl p-5 sm:p-7" aria-label={admin ? "Make an outreach pack" : "Send a gift"}>
        <p className="mb-4 inline-flex rounded-full border border-[var(--studio-gold)]/40 bg-[var(--studio-gold)]/10 px-2.5 py-1 text-xs font-medium text-[var(--studio-gold)]">{quotaBadge(q)}</p>
        <GiftForm defaultSender={data.senderName} cta={admin ? "Make outreach pack" : "Make their 3 ads"} hint={quotaHint(q)} onValues={setValues} />
      </section>
      <GiftPreview senderName={values.senderName} recipientName={values.recipientName} note={values.note} domain={siteDomain(values.url)} />
    </div>
  );
}

export function NewGiftView({ admin = false }: { admin?: boolean }) {
  const { data, error, mutate } = useSWR<GiftListResponse>("/api/ads/gifts", adsFetcher);
  return (
    <div className="space-y-6">
      <Link href="/ads/gifts" className="inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" aria-hidden />All gifts</Link>
      <GrowthHeader title={admin ? "Outreach gift pack" : "Send a gift"} lead={<>{GIFT_EXPLAIN} {GIFT_EXPLAIN_MORE}</>} />
      {error ? <LoadError message="We couldn't load this page." onRetry={() => void mutate()} />
        : !data ? <div aria-busy="true" aria-label="Loading"><Skeleton className="h-80 rounded-3xl" /></div>
        : <GiftNewBody data={data} admin={admin} />}
    </div>
  );
}
